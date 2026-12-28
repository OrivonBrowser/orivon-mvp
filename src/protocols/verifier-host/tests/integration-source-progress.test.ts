import { describe, expect, it } from 'vitest'
import type { StepReport } from '../../resolution/progress.js'
import type { GatherAsk, GatherAsker } from '../gather-asker.js'
import { createIntegrationSource } from '../integration-source.js'
import type { GatherSource } from '../protocol.js'
import { arweaveContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const MIB = 1024 * 1024
const ROW = 'https://arweave.example#arw-source'
const ARW = 'a'.repeat(43)
const SOURCE: GatherSource = { row: ROW, record: 'arw', name: 'Arweave example' }
const RECORDS = [{ type: 'arw', pointer: arweaveContent(ARW), provenance: { via: 'fixture' } }] as const
const FILE = Uint8Array.from({ length: Math.floor(2.5 * MIB) }, (_, index) => (index * 7 + 1) % 251)

/** A source holding one file, `/index.html`, that records the ask of each call. */
function holding (): { readonly asker: GatherAsker, readonly asks: GatherAsk[] } {
  const asks: GatherAsk[] = []
  const asker: GatherAsker = {
    ask: async (ask) => {
      asks.push(ask)
      const { call } = ask
      if (call.fn === 'mount') return { mountId: 'm1', identity: `arw:${ARW}`, pointers: [], ddoc: { status: 'met', refusals: [] } }
      if (call.fn === 'report') return { status: 'met', refusals: [] }
      return { found: true, servedPath: '/index.html', size: FILE.length, bytes: FILE.subarray(call.offset, call.offset + call.length) }
    },
    reply: () => {},
    progress: () => {}
  }
  return { asker, asks }
}

const nothing: StepReport = () => {}

async function drain (body: AsyncIterable<Uint8Array>): Promise<number> {
  let total = 0
  for await (const chunk of body) total += chunk.length
  return total
}

describe('the lines an installed source says while it loads a site', () => {
  it('are asked for on the mount only when the walk handed a report, and are that report', async () => {
    const { asker, asks } = holding()
    const source = createIntegrationSource({ source: SOURCE, asker, salt: 'aabbccdd' })
    await source.mount('site.eth', RECORDS, undefined, 'https://site.eth', { report: nothing })
    expect(asks[0]?.call.fn).toBe('mount')
    expect(asks[0]?.report).toBe(nothing)

    await source.mount('site.eth', RECORDS, undefined, 'https://site.eth')
    expect(Object.hasOwn(asks[1] ?? {}, 'report')).toBe(false)
  })

  it('are asked for on every read of the document when the request gave a report, and on no other read', async () => {
    const { asker, asks } = holding()
    const source = createIntegrationSource({ source: SOURCE, asker, salt: 'aabbccdd' })
    const site = await source.mount('site.eth', RECORDS, undefined, 'https://site.eth')

    const document = await site.open('/index.html', undefined, undefined, nothing)
    expect(await drain(document.body)).toBe(FILE.length)
    const readsOfDocument = asks.filter((ask) => ask.call.fn === 'read')
    expect(readsOfDocument.length).toBeGreaterThanOrEqual(3)
    expect(readsOfDocument.every((ask) => ask.report === nothing)).toBe(true)

    asks.length = 0
    const other = await site.open('/other.js', { start: 0, end: 99 })
    await drain(other.body)
    expect(asks.filter((ask) => ask.call.fn === 'read').every((ask) => !Object.hasOwn(ask, 'report'))).toBe(true)
  })

  it('are never asked for on the source\'s own account of its checks', async () => {
    const { asker, asks } = holding()
    const source = createIntegrationSource({ source: SOURCE, asker, salt: 'aabbccdd' })
    const site = await source.mount('site.eth', RECORDS, undefined, 'https://site.eth', { report: nothing })
    const document = await site.open('/index.html', undefined, undefined, nothing)
    await drain(document.body)
    await new Promise((resolve) => { setTimeout(resolve, 20) })
    const accounts = asks.filter((ask) => ask.call.fn === 'report')
    expect(accounts.length).toBeGreaterThan(0)
    expect(accounts.every((ask) => !Object.hasOwn(ask, 'report'))).toBe(true)
  })
})
