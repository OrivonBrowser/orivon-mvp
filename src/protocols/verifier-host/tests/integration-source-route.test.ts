// A source that runs as a page is asked on the tunnel its profile uses, on every call of a load: the mount, every read and the report. A call that named none would leave the source's own host to
// pick the route, and a node it reads through would answer from its own host's route.

import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../resolution/records.js'
import { createGatherAsker } from '../gather-asker.js'
import type { GatherAsk, GatherAsker } from '../gather-asker.js'
import { createIntegrationSource } from '../integration-source.js'
import type { FetchRoute, FromHost, GatherSource } from '../protocol.js'
import { arweaveContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const ROW = 'https://arweave.example#arw-source'
const ARW = 'a'.repeat(43)
const SOURCE: GatherSource = { row: ROW, record: 'arw', name: 'Arweave example' }
const arweave = (): NameRecord => ({ type: 'arw', pointer: arweaveContent(ARW), provenance: { via: 'fixture' } })

/** An asker that answers each call of a small site, recording what it was asked. */
function recording (): { readonly asker: GatherAsker, readonly asked: GatherAsk[] } {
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
  return { asker, asked }
}

async function loadOn (route?: FetchRoute): Promise<GatherAsk[]> {
  const { asker, asked } = recording()
  const site = await createIntegrationSource({ source: SOURCE, asker, salt: 'aabbccdd', ...(route === undefined ? {} : { route }) }).mount('site.eth', [arweave()], undefined, 'https://site.eth')
  const file = await site.open('/readme.txt', undefined, undefined, undefined)
  for await (const chunk of file.body) void chunk
  // The source is asked for its report once a stream is over.
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
  return asked
}

describe('the tunnel a source is asked on', () => {
  it.each(['nym', 'socks5', 'integration'] as const)('is named on every call of a load made in the %s profile: the mount, each read and the report', async (route) => {
    const asked = await loadOn(route)
    expect(asked.map(({ call }) => call.fn)).toEqual(expect.arrayContaining(['mount', 'read', 'report']))
    for (const ask of asked) expect(ask.route, ask.call.fn).toBe(route)
  })

  it('is left out for a load on the direct route, whether it is named or not', async () => {
    for (const asked of [await loadOn(), await loadOn('direct')]) {
      expect(asked.map(({ call }) => call.fn)).toEqual(expect.arrayContaining(['mount', 'read', 'report']))
      for (const ask of asked) expect('route' in ask, ask.call.fn).toBe(false)
    }
  })
})

describe('the call the host posts to main', () => {
  const posted = async (route: GatherAsk['route']): Promise<FromHost> => {
    const sent: FromHost[] = []
    const asker = createGatherAsker((message) => { sent.push(message) })
    const asking = asker.ask({ row: ROW, call: { fn: 'report', mountId: 'm1' }, onBehalfOf: 'load of site.eth', partition: 'k'.repeat(43), deadlineMs: 1000, ...(route === undefined ? {} : { route }) })
    asker.reply({ type: 'gather-reply', id: 1, ok: true, value: {} })
    await asking
    const [message] = sent
    if (message === undefined) throw new Error('nothing was posted')
    return message
  }

  it('carries the tunnel on a call that is not a mount, and none for the direct route', async () => {
    expect(await posted('nym')).toMatchObject({ type: 'gather-call', call: { fn: 'report' }, route: 'nym' })
    expect('route' in await posted(undefined)).toBe(false)
  })
})
