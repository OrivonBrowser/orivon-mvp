import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { reportedFailure } from '../../integration-host/channel-words.js'
import { callsOf, ETH, NET, NODE, rig, SITE } from '../../integration-host/tests/channel-fakes.js'
import type { Rig } from '../../integration-host/tests/channel-fakes.js'
import { OTHER_LANE_WINDOW } from '../../integration-host/channel-lane.js'
import { isEndedUnsent } from '../error-marks.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext, StandardRouter } from '../standard-router.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }
const never = new AbortController().signal

interface Setup {
  readonly router: StandardRouter
  readonly page: Rig
  readonly strikes: Array<[string, string]>
  readonly fallback: { calls: number }
  partiesSeen: Array<unknown>
}

/** An integration's provider first in the order, a plain provider after it, and a fake document behind the first. */
function setup (): Setup {
  const page = rig()
  const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
  const strikes: Array<[string, string]> = []
  const fallback = { calls: 0 }
  const partiesSeen: unknown[] = []
  let router: StandardRouter | undefined
  const provider = createIntegrationProvider({
    principal: NODE,
    name: 'Fixture node',
    where: 'a hidden page',
    codes: [NET],
    channelFor: async () => page.channel,
    partiesOf: (context: ProviderContext) => { const parties = router?.partiesOf(context); partiesSeen.push(parties); return parties },
    registry: view,
    strike: (principal, reason) => { strikes.push([principal, reason]) }
  })
  const next: CodeProvider = { id: 'next', name: 'next', where: 'here', codes: [NET], call: async () => { fallback.calls += 1; return 99 } }
  router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider, next], coreFor: () => [] }, now: () => Date.now() })
  return { router, page, strikes, fallback, partiesSeen }
}

const call = (setupped: Setup, fn = 'getBlockHeight', args: unknown[] = []): Promise<unknown> =>
  setupped.router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: NET, fn, args }, never)

async function answerNext (s: Setup, reply: Record<string, unknown>): Promise<void> {
  await settle()
  const sent = callsOf(s.page.sent)
  s.page.channel.receive({ type: 'reply', id: sent.at(-1)?.id, ...reply })
}

describe('the provider of a page-hosted integration', () => {
  it('lists the codes its declaration names and answers through the channel', async () => {
    const s = setup()
    const asked = call(s)
    await answerNext(s, { ok: true, value: 812 })
    await expect(asked).resolves.toBe(812)
    expect(s.fallback.calls).toBe(0)
  })

  it('hands the channel the context the call serves, found through the router, and the document nothing but depth and deadline', async () => {
    const s = setup()
    const asked = call(s)
    await answerNext(s, { ok: true, value: 1 })
    await asked
    expect(s.partiesSeen).toEqual([{ caller: SITE }])
    expect(JSON.stringify(s.page.sent)).not.toContain(SITE)
  })

  it('hands the channel the tunnel the chain serves, and the call the document makes inside it serves that tunnel too', async () => {
    const s = setup()
    const asked = s.router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth', tunnel: 'nym', provider: NODE })
    await settle()
    const sent = callsOf(s.page.sent)
    s.page.channel.receive({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [], serving: sent.at(-1)?.id })
    await settle()
    expect(s.partiesSeen).toEqual([{ caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth', internal: true, tunnel: 'nym' }])
    expect(s.page.seen.map((one) => one.parties)).toEqual([{ caller: NODE, root: 'internal:verifier', onBehalfOf: 'load of bisq.eth', tunnel: 'nym' }])
    s.page.channel.receive({ type: 'reply', id: sent.at(-1)?.id, ok: true, value: 5 })
    await expect(asked).resolves.toBe(5)
    expect(s.fallback.calls).toBe(0)
  })

  it('does not hand a tunnel to a call no tunnel is named for', async () => {
    const s = setup()
    const asked = call(s)
    await answerNext(s, { ok: true, value: 1 })
    await asked
    expect(s.partiesSeen).toEqual([{ caller: SITE }])
  })

  it('keeps the places of the host\'s channel that sites\' calls have not left for a call that serves a page the person opened, and posts that call before the sites\' calls waiting', async () => {
    const s = setup()
    const sites = ['https://a.example', 'https://b.example', 'https://d.example', 'https://e.example']
    const fromSite = (site: string): Promise<unknown> => s.router.forBroker.call({ caller: site, depth: 1, deadlineAt: Date.now() + 10_000, code: NET, fn: 'getBlockHeight', args: [] }, never)
    for (let index = 0; index < 14; index++) for (const site of sites) void fromSite(site)
    await settle()
    expect(callsOf(s.page.sent)).toHaveLength(OTHER_LANE_WINDOW)
    // A site's call past the places that sites' calls hold, those waiting in main among them, is refused by the channel and walks on to the next provider.
    await expect(fromSite('https://c.example')).resolves.toBe(99)
    expect(callsOf(s.page.sent)).toHaveLength(OTHER_LANE_WINDOW)
    void s.router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of site.fixturens', provider: NODE, lane: 'page' })
    await settle()
    const sent = callsOf(s.page.sent)
    expect(sent).toHaveLength(OTHER_LANE_WINDOW + 1)
    expect(Object.keys(sent.at(-1) ?? {}).sort()).toEqual(['args', 'code', 'deadlineAt', 'depth', 'fn', 'id', 'type'])
  })

  // A read's `limit` reaches the asker as `limit` (`integration-provider-limit.test.ts`).
  it.each(['invalid', 'timeout', 'denied', 'closed', 'notFound'] as const)('reaches the asker as unavailable when the integration reports %s, so the router walks on', async (reported) => {
    const s = setup()
    const asked = call(s)
    await answerNext(s, { ok: false, code: reported })
    await expect(asked).resolves.toBe(99)
    expect(s.fallback.calls).toBe(1)
  })

  it('walks on when the host cannot be reached, and when the call has no party the router knows', async () => {
    const s = setup()
    s.page.channel.close()
    await expect(call(s)).resolves.toBe(99)
    expect(s.fallback.calls).toBe(1)
  })

  it('strikes an answer that breaks the shape, and walks on', async () => {
    const s = setup()
    const asked = call(s)
    await answerNext(s, { ok: true, value: 'not a height' })
    await expect(asked).resolves.toBe(99)
    expect(s.strikes).toEqual([[NODE, expect.stringContaining('shape')]])
  })

  it('collapses an error whatever it carries, so no reason of the integration reaches the router', async () => {
    const page = rig()
    const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
    const seen: unknown[] = []
    const provider = createIntegrationProvider({
      principal: NODE, name: 'n', where: 'w', codes: [NET],
      channelFor: async () => { throw fail('denied', 'secret reason') },
      partiesOf: () => ({ caller: SITE }), registry: view, strike: () => {}
    })
    try {
      await provider.call(NET, 'getBlockHeight', [], { depth: 1, deadlineAt: Date.now() + 1000, signal: never })
    } catch (error) {
      seen.push(error)
    }
    expect(seen).toMatchObject([{ code: 'unavailable', message: expect.not.stringContaining('secret') }])
    expect(page.channel.provided()).toEqual([NET])
  })

  it('ends the walk as invalid, in the browser\'s own words, when the function declined the call on purpose, and counts it against nobody', async () => {
    const s = setup()
    const asked = call(s).catch((error: unknown) => error)
    await answerNext(s, { ok: false, code: 'invalid', refused: true, detail: 'the explorer rejected the transaction' })
    const seen = await asked
    expect(seen).toMatchObject({ code: 'invalid' })
    expect((seen as Error).message).not.toContain('explorer')
    expect(s.fallback.calls).toBe(0)
    expect(s.strikes).toEqual([])
  })

  it('ends the walk as limit, in the browser\'s own words, when the function said the call reached a limit it keeps, and counts it against nobody', async () => {
    const s = setup()
    const asked = call(s).catch((error: unknown) => error)
    await answerNext(s, { ok: false, code: 'limit', limited: true, detail: 'the space of this site is full' })
    const seen = await asked
    expect(seen).toMatchObject({ code: 'limit' })
    expect((seen as Error).message).not.toContain('space')
    expect(s.fallback.calls).toBe(0)
    expect(s.strikes).toEqual([])
  })

  it('walks on, as before, from a function that failed with a limit of a nested call, since only the error `limit` makes ends the walk', async () => {
    const s = setup()
    const asked = call(s)
    await answerNext(s, { ok: false, code: 'limit' })
    await expect(asked).resolves.toBe(99)
    expect(s.fallback.calls).toBe(1)
  })

  it('walks on, as before, from a function that threw an invalid of its own, since only the error `refusal` makes ends the walk', async () => {
    const s = setup()
    const asked = call(s)
    await answerNext(s, { ok: false, code: 'invalid' })
    await expect(asked).resolves.toBe(99)
    expect(s.fallback.calls).toBe(1)
  })
})

describe('an Ethereum node that is a page', () => {
  const ethModule = OFFICIAL_MODULES.find((module) => module.code === ETH) as StandardModule
  const transaction = { to: '0xeeeeeeee14d718c2b47d9923deab1335e144eeee' }

  /** A node first in the order for ETH_NET_0_1, a provider that answers right after it, and a fake document behind the node. */
  function ethSetup (): Setup {
    const page = rig({ eth: true, declared: { provides: [ETH], uses: [NET] } })
    page.channel.receive({ type: 'ready', provides: [ETH] })
    const view = createStandardRegistry([ethModule]).asView()
    const strikes: Array<[string, string]> = []
    const fallback = { calls: 0 }
    let router: StandardRouter | undefined
    const provider = createIntegrationProvider({
      principal: NODE, name: 'Fixture node', where: 'a hidden page', codes: [ETH],
      channelFor: async () => page.channel,
      partiesOf: (context: ProviderContext) => router?.partiesOf(context),
      registry: view,
      strike: (principal, reason) => { strikes.push([principal, reason]) }
    })
    const next: CodeProvider = { id: 'next', name: 'next', where: 'here', codes: [ETH], call: async () => { fallback.calls += 1; return { data: new Uint8Array([1]), revert: null, offchainLookup: null } } }
    router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider, next], coreFor: () => [] }, now: () => Date.now() })
    return { router, page, strikes, fallback, partiesSeen: [] }
  }

  const ask = async (s: Setup): Promise<unknown> =>
    await s.router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: ETH, fn: 'call', args: [transaction] }, never)

  it('is walked past when its answer to call sets two of the fields, or none: the asker gets the next provider, and the node is struck', async () => {
    for (const reply of [
      { data: new Uint8Array([1]), revert: new Uint8Array([2]), offchainLookup: null },
      { data: null, revert: null, offchainLookup: null }
    ]) {
      const s = ethSetup()
      const asked = ask(s)
      await answerNext(s, { ok: true, value: reply })
      await expect(asked).resolves.toEqual({ data: new Uint8Array([1]), revert: null, offchainLookup: null })
      expect(s.fallback.calls).toBe(1)
      expect(s.strikes).toHaveLength(1)
    }
  })

  it('answers when exactly one field is set, including an off-chain lookup the browser does not follow', async () => {
    const s = ethSetup()
    const asked = ask(s)
    await answerNext(s, { ok: true, value: { data: null, revert: null, offchainLookup: new Uint8Array([9]) } })
    await expect(asked).resolves.toEqual({ data: null, revert: null, offchainLookup: new Uint8Array([9]) })
    expect(s.fallback.calls).toBe(0)
    expect(s.strikes).toEqual([])
  })

  it('ends the walk with timeout when a send fails, so no provider after the node is handed the transaction', async () => {
    const s = ethSetup()
    const asked = s.router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: ETH, fn: 'sendRawTransaction', args: [new Uint8Array([2, 1])] }, never)
    const seen = asked.catch((error: unknown) => error)
    await answerNext(s, { ok: false, code: 'unavailable' })
    await expect(seen).resolves.toMatchObject({ code: 'timeout' })
    expect(s.fallback.calls).toBe(0)
  })

  it('ends a send the node said sent and kept nothing as unavailable in the node\'s words, and no provider after the node is handed the transaction', async () => {
    const s = ethSetup()
    const asked = s.router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: ETH, fn: 'sendRawTransaction', args: [new Uint8Array([2, 1])] }, never).catch((error: unknown) => error)
    await answerNext(s, { ok: false, code: 'unavailable', unsent: true, words: 'the node is not running' })
    await expect(asked).resolves.toMatchObject({ code: 'unavailable', message: 'Fixture node: the node is not running' })
    expect(s.fallback.calls).toBe(0)
    expect(s.strikes).toEqual([])
  })

  it('walks on past a read the node said sent nothing, as it does for any read that fails', async () => {
    const s = ethSetup()
    const asked = s.router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: ETH, fn: 'call', args: [transaction] }, never)
    await answerNext(s, { ok: false, code: 'unavailable', unsent: true, words: 'the node is not running' })
    await expect(asked).resolves.toMatchObject({ data: new Uint8Array([1]) })
    expect(s.fallback.calls).toBe(1)
  })

  it('reads a send the service declined as invalid and not as a timeout, and no provider after the node is handed the transaction', async () => {
    const s = ethSetup()
    const asked = s.router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: ETH, fn: 'sendRawTransaction', args: [new Uint8Array([2, 1])] }, never)
    const seen = asked.catch((error: unknown) => error)
    await answerNext(s, { ok: false, code: 'invalid', refused: true })
    await expect(seen).resolves.toMatchObject({ code: 'invalid' })
    expect(s.fallback.calls).toBe(0)
    expect(s.strikes).toEqual([])
  })
})

describe('a code a site defines, with a function that writes', () => {
  const MINE = 'MYCOIN_0_1@x.eth'
  const mine = { ...moduleJson(), code: MINE } as StandardModule
  const providerOver = (error: unknown) => createIntegrationProvider({
    principal: NODE, name: 'n', where: 'w', codes: [MINE],
    channelFor: async () => { throw error },
    partiesOf: () => ({ caller: SITE }), registry: createStandardRegistry([mine]).asView(), strike: () => {}
  })
  const context = { depth: 1, deadlineAt: Date.now() + 1000, signal: never }

  it('ends the router walk with timeout when the write fails, so no provider after this one is handed the bytes', async () => {
    await expect(providerOver(fail('unavailable', 'gone')).call(MINE, 'broadcastTransaction', [new Uint8Array([1])], context)).rejects.toMatchObject({ code: 'timeout' })
  })

  it('still reaches the asker as unavailable when a read fails, so the router walks on', async () => {
    await expect(providerOver(fail('unavailable', 'gone')).call(MINE, 'getBlockHeight', [], context)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('ends a write the integration said sent and kept nothing as unavailable, in its words under its name, and marks it so the router ends its walk there', async () => {
    const unsent = reportedFailure({ code: 'unavailable', unsent: true, words: 'nothing was sent: the node is down' })
    const ended = await providerOver(unsent).call(MINE, 'broadcastTransaction', [new Uint8Array([1])], context).catch((error: unknown) => error)
    expect(ended).toMatchObject({ code: 'unavailable', message: 'n: nothing was sent: the node is down' })
    expect(isEndedUnsent(ended)).toBe(true)
  })

  it('leaves a read the integration said sent nothing unmarked, so the router walks on, and ends a write that only failed as timeout, marked by nothing', async () => {
    const unsent = reportedFailure({ code: 'unavailable', unsent: true, words: 'nothing was sent' })
    const read = await providerOver(unsent).call(MINE, 'getBlockHeight', [], context).catch((error: unknown) => error)
    expect(read).toMatchObject({ code: 'unavailable', message: 'n: nothing was sent' })
    expect(isEndedUnsent(read)).toBe(false)
    const failed = await providerOver(reportedFailure({ code: 'unavailable', words: 'the node answered 500' })).call(MINE, 'broadcastTransaction', [new Uint8Array([1])], context).catch((error: unknown) => error)
    expect(failed).toMatchObject({ code: 'timeout' })
    expect(isEndedUnsent(failed)).toBe(false)
  })

  it('bounds those words as a report\'s are, and tells a bare unavailable when there are none or they are empty once cleaned', async () => {
    const long = await providerOver(reportedFailure({ code: 'unavailable', unsent: true, words: `${'w'.repeat(200)}` })).call(MINE, 'broadcastTransaction', [new Uint8Array([1])], context).catch((error: unknown) => error as Error)
    expect(long).toMatchObject({ code: 'unavailable' })
    expect((long as Error).message.length).toBeLessThanOrEqual('n: '.length + 80)
    for (const words of [undefined, '', '   \n  ']) {
      const bare = await providerOver(reportedFailure({ code: 'unavailable', unsent: true, ...(words === undefined ? {} : { words }) })).call(MINE, 'broadcastTransaction', [new Uint8Array([1])], context).catch((error: unknown) => error as Error)
      expect(bare, JSON.stringify(words)).toMatchObject({ code: 'unavailable' })
      expect((bare as Error).message, JSON.stringify(words)).not.toContain('n:')
    }
  })

  it('keeps every other failure of a write as timeout, in the integration\'s words when it gave some, and reads the same claim of a read as unavailable in its words', async () => {
    const said = reportedFailure({ code: 'unavailable', words: 'the node answered 500' })
    await expect(providerOver(said).call(MINE, 'broadcastTransaction', [new Uint8Array([1])], context)).rejects.toMatchObject({ code: 'timeout', message: 'n: the node answered 500' })
    const unsent = reportedFailure({ code: 'unavailable', unsent: true, words: 'nothing was sent' })
    await expect(providerOver(unsent).call(MINE, 'getBlockHeight', [], context)).rejects.toMatchObject({ code: 'unavailable', message: 'n: nothing was sent' })
  })

  it('refuses a call its route cannot serve as unavailable even when it writes, and never asks the host', async () => {
    const asked: string[] = []
    const refusing = createIntegrationProvider({
      principal: NODE, name: 'n', where: 'w', codes: [MINE],
      channelFor: async () => { asked.push('channel'); throw fail('unavailable', 'gone') },
      partiesOf: () => ({ caller: SITE }), registry: createStandardRegistry([mine]).asView(), strike: () => {},
      serves: (parties) => { asked.push(parties.caller); throw fail('unavailable', 'not by this route') }
    })
    await expect(refusing.call(MINE, 'broadcastTransaction', [new Uint8Array([1])], context)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(refusing.call(MINE, 'getBlockHeight', [], context)).rejects.toMatchObject({ code: 'unavailable' })
    expect(asked).toEqual([SITE, SITE])
  })

  it('asks for the host the call is served by: the instance on the tunnel `serves` names, and the integration\'s own host when it names none', async () => {
    const routes: Array<string | undefined> = []
    const provider = (route: 'nym' | undefined) => createIntegrationProvider({
      principal: NODE, name: 'n', where: 'w', codes: [MINE],
      channelFor: async (_principal, on) => { routes.push(on); throw fail('unavailable', 'gone') },
      partiesOf: () => ({ caller: SITE }), registry: createStandardRegistry([mine]).asView(), strike: () => {},
      serves: () => route
    })
    await expect(provider('nym').call(MINE, 'getBlockHeight', [], context)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(provider(undefined).call(MINE, 'getBlockHeight', [], context)).rejects.toMatchObject({ code: 'unavailable' })
    expect(routes).toEqual(['nym', undefined])
  })

  it('says which host a space is handed to: the instance on the tunnel `serves` names, and the integration\'s own host when it names none', async () => {
    const handed: Array<[string, string, string | undefined]> = []
    const provider = (route: 'nym' | undefined) => createIntegrationProvider({
      principal: NODE, name: 'n', where: 'w', codes: [MINE],
      channelFor: async () => ({ call: async () => { throw fail('unavailable', 'gone') } }) as unknown as Awaited<ReturnType<Parameters<typeof createIntegrationProvider>[0]['channelFor']>>,
      partiesOf: () => ({ caller: SITE }), registry: createStandardRegistry([mine]).asView(), strike: () => {},
      serves: () => route, partitionOf: () => `stamp-${String(route)}`, handed: (principal, space, _call, on) => { handed.push([principal, space, on]) }
    })
    await expect(provider('nym').call(MINE, 'getBlockHeight', [], context)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(provider(undefined).call(MINE, 'getBlockHeight', [], context)).rejects.toMatchObject({ code: 'unavailable' })
    expect(handed).toEqual([[NODE, 'stamp-nym', 'nym'], [NODE, 'stamp-undefined', undefined]])
  })

  it('says which host it asked once the host is started and before the call is sent, and says nothing when no host could be started', async () => {
    const order: string[] = []
    const make = (started: boolean) => createIntegrationProvider({
      principal: NODE, name: 'n', where: 'w', codes: [MINE],
      channelFor: async (_principal, route) => {
        if (!started) throw fail('unavailable', 'no host')
        order.push(`host ${String(route)}`)
        return { call: async () => { order.push('sent'); throw fail('unavailable', 'gone') } } as unknown as Awaited<ReturnType<Parameters<typeof createIntegrationProvider>[0]['channelFor']>>
      },
      partiesOf: () => ({ caller: SITE }), registry: createStandardRegistry([mine]).asView(), strike: () => {}, serves: () => 'nym'
    })
    const asked = { ...context, hostAsked: (route: string | undefined) => { order.push(`asked ${String(route)}`) } }
    await expect(make(true).call(MINE, 'getBlockHeight', [], asked)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(make(false).call(MINE, 'getBlockHeight', [], asked)).rejects.toMatchObject({ code: 'unavailable' })
    expect(order).toEqual(['host nym', 'asked nym', 'sent'])
  })

  describe('the record of a stamp the call hands', () => {
    const reached: string[] = []
    const over = (record: { handed?: () => void | Promise<void>, hostAsked?: () => void | Promise<void> }) => createIntegrationProvider({
      principal: NODE, name: 'n', where: 'w', codes: [MINE],
      channelFor: async () => ({ call: async () => { reached.push('call'); return 7 } }) as unknown as Awaited<ReturnType<Parameters<typeof createIntegrationProvider>[0]['channelFor']>>,
      partiesOf: () => ({ caller: SITE }), registry: createStandardRegistry([mine]).asView(), strike: () => {},
      partitionOf: () => 'stamp', ...(record.handed === undefined ? {} : { handed: record.handed })
    })
    const asked = (hostAsked?: () => void | Promise<void>) => ({ ...context, ...(hostAsked === undefined ? {} : { hostAsked }) })

    it('is waited for before the call is sent, whichever of the two ways records it', async () => {
      reached.length = 0
      let release: (() => void) | undefined
      const slow = async (): Promise<void> => { await new Promise<void>((resolve) => { release = resolve }) }
      const byHanded = over({ handed: slow }).call(MINE, 'getBlockHeight', [], context)
      await Promise.resolve()
      await Promise.resolve()
      expect(reached).toEqual([])
      release?.()
      await expect(byHanded).resolves.toBe(7)
      const byHost = over({}).call(MINE, 'getBlockHeight', [], asked(slow))
      await Promise.resolve()
      await Promise.resolve()
      expect(reached).toEqual(['call'])
      release?.()
      await expect(byHost).resolves.toBe(7)
      expect(reached).toEqual(['call', 'call'])
    })

    it('sends nothing when the record is refused, by a throw or a rejection, and says unavailable for a write as for a read', async () => {
      reached.length = 0
      const refusals: Array<() => void | Promise<void>> = [() => { throw fail('limit', 'full') }, async () => { throw new Error('refused') }]
      for (const refuse of refusals) {
        for (const fn of ['getBlockHeight', 'broadcastTransaction']) {
          await expect(over({ handed: refuse }).call(MINE, fn, [], context)).rejects.toMatchObject({ code: 'unavailable' })
          await expect(over({}).call(MINE, fn, [], asked(refuse))).rejects.toMatchObject({ code: 'unavailable' })
        }
      }
      expect(reached).toEqual([])
    })
  })

  it('records the stamp named again once the host is started and sends that one, never the stamp named before the host was', async () => {
    const handed: string[] = []
    const sent: unknown[] = []
    let started = 0
    const provider = createIntegrationProvider({
      principal: NODE, name: 'n', where: 'w', codes: [MINE],
      channelFor: async () => { started += 1; return { call: async (given: { readonly partition?: string }) => { sent.push(given.partition); return 7 } } as unknown as Awaited<ReturnType<Parameters<typeof createIntegrationProvider>[0]['channelFor']>> },
      partiesOf: () => ({ caller: SITE }), registry: createStandardRegistry([mine]).asView(), strike: () => {},
      partitionOf: () => `stamp-${String(started)}`, handed: (_principal, space) => { handed.push(space) }
    })
    await expect(provider.call(MINE, 'getBlockHeight', [], context)).resolves.toBe(7)
    expect(handed).toEqual(['stamp-1'])
    expect(sent).toEqual(['stamp-1'])
  })

  it('reads a function the module does not define as a read, and a prototype name as no function at all', async () => {
    for (const fn of ['noSuchFunction', 'toString', '__proto__']) {
      await expect(providerOver(fail('unavailable', 'gone')).call(MINE, fn, [], context)).rejects.toMatchObject({ code: 'unavailable' })
    }
  })
})
