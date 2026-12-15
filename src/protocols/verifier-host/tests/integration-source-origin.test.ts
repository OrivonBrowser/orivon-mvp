// A mount of a source tells main the origin of the page whose space the key stands for, and the tunnel of its profile, so main can hand the source the stamp of the site made with the generation a Delete
// raised; a partition that names its own generation (a code read's) and a load with no profile space name no origin, and no call but the mount carries one.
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
const RECORD: NameRecord = { type: 'arw', pointer: arweaveContent(ARW), provenance: { via: 'fixture' } }

function asking (): { asked: GatherAsk[], asker: GatherAsker } {
  const asked: GatherAsk[] = []
  const asker: GatherAsker = {
    ask: async (ask) => {
      asked.push(ask)
      return ask.call.fn === 'mount' ? { mountId: 'm1', identity: `arw:${ARW}`, pointers: [], ddoc: { status: 'met', refusals: [] } } : { status: 'met', refusals: [] }
    },
    reply: () => {},
    progress: () => {}
  }
  return { asked, asker }
}

async function mountedAs (partition: string | undefined, route?: FetchRoute): Promise<GatherAsk[]> {
  const { asked, asker } = asking()
  await createIntegrationSource({ source: SOURCE, asker, salt: 'aabbccdd', ...(route === undefined ? {} : { route }) }).mount('site.eth', [RECORD], undefined, partition)
  return asked
}

describe('the origin a mount of a source names', () => {
  it('is the partition of the page, on the mount alone, and the key is still the one the host holds the mount by', async () => {
    const asked = await mountedAs('https://hash.arw.orivon')
    const mount = asked.find((ask) => ask.call.fn === 'mount')
    expect(mount?.origin).toBe('https://hash.arw.orivon')
    expect(mount?.partition).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(asked.filter((ask) => ask.call.fn !== 'mount').every((ask) => ask.origin === undefined && ask.route === undefined)).toBe(true)
  })

  it('names the tunnel of the profile the page is read on, and none for the direct route', async () => {
    expect((await mountedAs('https://hash.arw.orivon', 'nym')).find((ask) => ask.call.fn === 'mount')).toMatchObject({ origin: 'https://hash.arw.orivon', route: 'nym' })
    expect((await mountedAs('https://hash.arw.orivon', 'direct')).find((ask) => ask.call.fn === 'mount')?.route).toBeUndefined()
  })

  it('is none for a code read\'s partition, which names its generation, and for a load with no profile space', async () => {
    for (const partition of ['code:app.example#2', undefined]) expect((await mountedAs(partition)).every((ask) => ask.origin === undefined && ask.route === undefined), String(partition)).toBe(true)
  })

  it('says a load has no profile space on its mount alone, and a code read\'s or a page\'s mount does not say so', async () => {
    const mountOf = async (partition: string | undefined): Promise<GatherAsk | undefined> => (await mountedAs(partition)).find((ask) => ask.call.fn === 'mount')
    expect((await mountOf(undefined))?.unspaced).toBe(true)
    expect((await mountOf('code:app.example#2'))?.unspaced).toBeUndefined()
    expect((await mountOf('https://hash.arw.orivon'))?.unspaced).toBeUndefined()
    expect((await mountedAs(undefined)).filter((ask) => ask.call.fn !== 'mount').every((ask) => ask.unspaced === undefined)).toBe(true)
  })
})

describe('the gather-call a mount is posted as', () => {
  it('carries the origin and the tunnel, and a call that names none carries none', async () => {
    const posted: FromHost[] = []
    const asker = createGatherAsker((message) => { posted.push(message) })
    const mount = { fn: 'mount', recordType: 'arw', value: ARW, partition: 'k'.repeat(43) } as const
    const calls = [
      asker.ask({ row: ROW, call: mount, onBehalfOf: 'load of site.eth', partition: mount.partition, deadlineMs: 1000, origin: 'https://hash.arw.orivon', route: 'socks5' }),
      asker.ask({ row: ROW, call: mount, onBehalfOf: 'load of site.eth', partition: mount.partition, deadlineMs: 1000 })
    ]
    expect(posted).toHaveLength(2)
    expect(posted[0]).toMatchObject({ type: 'gather-call', origin: 'https://hash.arw.orivon', route: 'socks5' })
    expect(posted[1]).not.toHaveProperty('origin')
    expect(posted[1]).not.toHaveProperty('route')
    expect(posted[1]).not.toHaveProperty('unspaced')
    for (const [at, message] of posted.entries()) if (message.type === 'gather-call') asker.reply({ type: 'gather-reply', id: message.id, ok: true, value: at })
    await Promise.all(calls)
  })
})
