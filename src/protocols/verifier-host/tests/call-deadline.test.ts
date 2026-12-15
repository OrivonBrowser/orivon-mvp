// How long the host waits for a call to an integration: a direct call keeps the 30 s a mount and a read were written with, on both sides of main, and a call on a route waits as long as the route's pace
// stretches it to, never past the most main lets one call take.
import { describe, expect, it } from 'vitest'
import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE } from '../../route-pace.js'
import type { RouteProfile } from '../../route-pace.js'
import type { NameRecord } from '../../resolution/records.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { createGatherAsker } from '../gather-asker.js'
import type { GatherAsk, GatherAsker } from '../gather-asker.js'
import { createIntegrationSource } from '../integration-source.js'
import { MAX_GATHER_MS } from '../gather-protocol.js'
import type { GatherSource } from '../protocol.js'
import { callDeadlineMs } from '../pace.js'
import type { ProtocolAsk, ProtocolAsker } from '../protocol-asker.js'
import { createSchemeAnswerer } from '../scheme-answerer.js'
import { arweaveContent } from '../../resolution/tests/content-pointers.test-helpers.js'

/** A route that waits one and a half times what a direct connection does: neither direct nor so slow that the cap hides the stretch. */
const MIDDLING: RouteProfile = { id: 'middling', roundTripMs: 750, coldStartMs: 0, bytesPerSecond: 1_000_000 }

describe('callDeadlineMs', () => {
  it('keeps a direct route\'s wait exactly, whatever the wait is', () => {
    for (const directMs of [5_000, 30_000, 45_000]) {
      expect(callDeadlineMs(DIRECT_ROUTE, directMs)).toBe(directMs)
      expect(callDeadlineMs(DIRECT_ROUTE, directMs, true)).toBe(directMs)
    }
  })

  it('stretches a call by the route\'s pace', () => {
    expect(callDeadlineMs(new RouteMeter(MIDDLING), 30_000)).toBe(45_000)
    expect(callDeadlineMs(new RouteMeter(MIDDLING), 20_000)).toBe(30_000)
  })

  it('gives a route that is not up yet the time to come up on a mount only, and a route that is up none', () => {
    const cold = new RouteMeter({ ...MIDDLING, coldStartMs: 5_000 })
    expect(callDeadlineMs(cold, 30_000)).toBe(45_000)
    expect(callDeadlineMs(cold, 30_000, true)).toBe(50_000)
    cold.markUp()
    expect(callDeadlineMs(cold, 30_000, true)).toBe(45_000)
  })

  it('never goes past the most main lets one call take, however slow the route is', () => {
    expect(callDeadlineMs(new RouteMeter(TUNNEL_PROFILE), 30_000)).toBe(MAX_GATHER_MS)
    expect(callDeadlineMs(new RouteMeter(TUNNEL_PROFILE), 30_000, true)).toBe(MAX_GATHER_MS)
  })

  it('never shortens a wait, even for a route that declares itself faster than the one the waits were written for', () => {
    expect(callDeadlineMs(new RouteMeter({ ...MIDDLING, roundTripMs: 100 }), 30_000)).toBe(30_000)
  })
})

const CLAIM: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }
const MOUNTED = { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null }
const ANSWER = { status: 200, headers: [], size: 1, bytes: new Uint8Array([1]), end: true }

async function schemeDeadlines (route: 'direct' | 'nym', paceOf?: Parameters<typeof createSchemeAnswerer>[0]['paceOf']): Promise<Array<readonly [string, number]>> {
  const asked: ProtocolAsk[] = []
  const asker: ProtocolAsker = {
    ask: async (ask) => {
      asked.push(ask)
      if (ask.call.fn === 'canonical') return { name: 'hello', refusal: null }
      return ask.call.fn === 'mount' ? MOUNTED : ANSWER
    },
    reply: () => {},
    progress: () => {}
  }
  const answerer = createSchemeAnswerer({ asker, claimOf: (scheme) => scheme === CLAIM.scheme ? CLAIM : undefined, salt: 'ab'.repeat(32), served: () => undefined, ...(paceOf === undefined ? {} : { paceOf }) })
  const site = await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined, undefined, route)
  await site.open('/a', undefined, undefined, undefined, '')
  return asked.map((ask) => [ask.call.fn, ask.deadlineMs] as const)
}

describe('the deadlines of a scheme row\'s calls', () => {
  it('are 5 s, 30 s and 30 s on a direct route, with or without a pace', async () => {
    const direct = [['canonical', 5_000], ['mount', 30_000], ['read', 30_000]]
    expect(await schemeDeadlines('direct')).toEqual(direct)
    expect(await schemeDeadlines('direct', () => DIRECT_ROUTE)).toEqual(direct)
  })

  it('stretch the mount and the read on a route and leave the spelling at 5 s', async () => {
    expect(await schemeDeadlines('nym', () => new RouteMeter(MIDDLING))).toEqual([['canonical', 5_000], ['mount', 45_000], ['read', 45_000]])
  })

  it('stop at what main lets one call take on a tunnel', async () => {
    expect(await schemeDeadlines('nym', () => new RouteMeter(TUNNEL_PROFILE))).toEqual([['canonical', 5_000], ['mount', MAX_GATHER_MS], ['read', MAX_GATHER_MS]])
  })

  it('ask the pace of the route the load is on', async () => {
    const seen: string[] = []
    await schemeDeadlines('nym', (route) => { seen.push(route); return DIRECT_ROUTE })
    expect(new Set(seen)).toEqual(new Set(['nym']))
  })
})

const ROW = 'https://arweave.example#arw-source'
const ARW = 'a'.repeat(43)
const SOURCE: GatherSource = { row: ROW, record: 'arw', name: 'Arweave example' }
const arweave = (): NameRecord => ({ type: 'arw', pointer: arweaveContent(ARW), provenance: { via: 'fixture' } })

async function gatherDeadlines (route?: 'nym', pace?: RouteMeter): Promise<Array<readonly [string, number]>> {
  const asked: GatherAsk[] = []
  const asker: GatherAsker = {
    ask: async (ask) => {
      asked.push(ask)
      const { call } = ask
      if (call.fn === 'mount') return { mountId: 'm1', identity: `arw:${ARW}`, pointers: [], ddoc: { status: 'met', refusals: [] } }
      if (call.fn === 'report') return { status: 'met', refusals: [] }
      return { found: true, servedPath: call.path, size: 2, bytes: new Uint8Array([104, 105]) }
    },
    reply: () => {},
    progress: () => {}
  }
  const site = await createIntegrationSource({ source: SOURCE, asker, salt: 'aabbccdd', ...(route === undefined ? {} : { route }), ...(pace === undefined ? {} : { pace }) }).mount('site.eth', [arweave()], undefined, 'https://site.eth')
  const file = await site.open('/readme.txt', undefined, undefined, undefined)
  for await (const chunk of file.body) void chunk
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
  return asked.filter((ask) => ask.call.fn !== 'report').map((ask) => [ask.call.fn, ask.deadlineMs] as const)
}

describe('the deadlines of a source that runs as a page', () => {
  it('are 30 s for a mount and a read on a direct route', async () => {
    expect(await gatherDeadlines()).toEqual([['mount', 30_000], ['read', 30_000]])
  })

  it('stretch with the pace of the route they are answered on, up to what main lets one call take', async () => {
    expect(await gatherDeadlines('nym', new RouteMeter(MIDDLING))).toEqual([['mount', 45_000], ['read', 45_000]])
    expect(await gatherDeadlines('nym', new RouteMeter(TUNNEL_PROFILE))).toEqual([['mount', MAX_GATHER_MS], ['read', MAX_GATHER_MS]])
  })

  it('are the asker\'s to carry: it hands main the stretched figure, which its own clamp leaves alone up to the same cap', () => {
    const posted: unknown[] = []
    void createGatherAsker((message) => { posted.push(message) }).ask({ row: ROW, call: { fn: 'report', mountId: 'm' }, onBehalfOf: 'x', partition: 'p', deadlineMs: MAX_GATHER_MS })
    expect(posted).toMatchObject([{ type: 'gather-call', deadlineMs: MAX_GATHER_MS }])
  })
})
