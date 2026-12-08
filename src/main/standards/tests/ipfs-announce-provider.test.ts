import { describe, expect, it, vi } from 'vitest'
import type { Announced, AnnounceCall, Announcer, Named, PublishedList } from '../../announce/announcer.js'
import { createAnnouncer } from '../../announce/announcer.js'
import { AnnounceStats } from '../../announce/stats.js'
import { PUBLISH } from '../../announce/yes-sheet.js'
import type { IpfsPublished } from '../../../protocols/verifier-host/keep-protocol.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { runConformance } from '../../../standards/conformance.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import type { BuiltinEnvironment } from '../builtin-providers/environment.js'
import { createIpfsAnnounceProvider, IPFS_ANNOUNCE_PROVIDER_ID } from '../builtin-providers/ipfs-announce.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://site.example'
const NOW = 1_000_000
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const signal = new AbortController().signal
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE, sender: 9 } : undefined, routedApp: () => false }

const sent: Announced = { verdict: 'ok', blocks: 1, bytes: 5 }
const NAME = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const named: Named = { verdict: 'ok', name: NAME, sequence: 1, peers: 2 }
const listed: PublishedList = { relay: 'set', reachable: true, reach: 'relay', sites: [] }

function announcerOf (): { [K in keyof Announcer]: ReturnType<typeof vi.fn> } {
  return {
    provide: vi.fn(async () => sent),
    unprovide: vi.fn(async () => true),
    published: vi.fn(async () => listed),
    keyCreate: vi.fn(async (_call: AnnounceCall, label: string) => ({ label, name: NAME })),
    namePublish: vi.fn(async () => named),
    yes: vi.fn()
  } as never
}

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('IPFS_0_2 publishing over the browser\'s own provider', () => {
  it('is a provider of the publish and address groups of IPFS_0_2 and of nothing else', () => {
    const provider = createIpfsAnnounceProvider(announcerOf() as never, env)
    expect(provider.id).toBe(IPFS_ANNOUNCE_PROVIDER_ID)
    expect(provider.codes).toEqual(['IPFS_0_2', 'IPFS_0_3'])
    expect(provider.groups).toEqual({ IPFS_0_2: ['publish', 'address'], IPFS_0_3: ['publish', 'address'] })
  })

  it('hands each call to the announcer for the caller that made it, with its page, its tab, the time it has left and its end of interest', async () => {
    const announcer = announcerOf()
    const provider = createIpfsAnnounceProvider(announcer as never, env)
    expect(await provider.call('IPFS_0_2', 'provide', [ROOT], ctx)).toEqual(sent)
    expect(announcer['provide']).toHaveBeenCalledWith({ caller: SITE, origin: SITE, sender: 9, ms: 20_000, signal }, ROOT)
    expect(await provider.call('IPFS_0_2', 'unprovide', [ROOT], ctx)).toBe(true)
    expect(announcer['unprovide']).toHaveBeenCalledWith(expect.objectContaining({ caller: SITE }), ROOT)
    expect(await provider.call('IPFS_0_2', 'published', [], ctx)).toEqual(listed)
    expect(await provider.call('IPFS_0_2', 'keyCreate', ['site'], ctx)).toEqual({ label: 'site', name: NAME })
    expect(await provider.call('IPFS_0_2', 'namePublish', ['site', ROOT], ctx)).toEqual(named)
    expect(announcer['namePublish']).toHaveBeenCalledWith(expect.objectContaining({ caller: SITE }), 'site', ROOT, undefined)
  })

  it('hands the lifetime a page asks of a name to the announcer under IPFS_0_3, and nothing of it under IPFS_0_2', async () => {
    const announcer = announcerOf()
    const provider = createIpfsAnnounceProvider(announcer as never, env)
    await provider.call('IPFS_0_3', 'namePublish', ['site', ROOT, { lifetime: 86_400 }], ctx)
    expect(announcer['namePublish']).toHaveBeenLastCalledWith(expect.objectContaining({ caller: SITE }), 'site', ROOT, 86_400)
    await provider.call('IPFS_0_3', 'namePublish', ['site', ROOT], ctx)
    expect(announcer['namePublish']).toHaveBeenLastCalledWith(expect.objectContaining({ caller: SITE }), 'site', ROOT, undefined)
    await provider.call('IPFS_0_3', 'namePublish', ['site', ROOT, {}], ctx)
    expect(announcer['namePublish']).toHaveBeenLastCalledWith(expect.objectContaining({ caller: SITE }), 'site', ROOT, undefined)
    await provider.call('IPFS_0_2', 'namePublish', ['site', ROOT, { lifetime: 86_400 }], ctx)
    expect(announcer['namePublish']).toHaveBeenLastCalledWith(expect.objectContaining({ caller: SITE }), 'site', ROOT, undefined)
  })

  it('tells a name\'s put (done or pending) under IPFS_0_3 and leaves it out under IPFS_0_2, whose result has no such field', async () => {
    const early: Named = { verdict: 'ok', name: NAME, sequence: 1, peers: 0, put: 'pending' }
    const announcer = announcerOf()
    announcer['namePublish']?.mockResolvedValue(early)
    const provider = createIpfsAnnounceProvider(announcer as never, env)
    expect(await provider.call('IPFS_0_3', 'namePublish', ['site', ROOT], ctx)).toEqual(early)
    expect(await provider.call('IPFS_0_2', 'namePublish', ['site', ROOT], ctx)).toEqual({ verdict: 'ok', name: NAME, sequence: 1, peers: 0 })
    const refused: Named = { verdict: 'declined' }
    announcer['namePublish']?.mockResolvedValue(refused)
    expect(await provider.call('IPFS_0_2', 'namePublish', ['site', ROOT], ctx)).toEqual(refused)
  })

  it('answers unavailable for a routed app, a function it does not have and a code that is not IPFS_0_2, and asks the announcer nothing', async () => {
    const announcer = announcerOf()
    const routed = createIpfsAnnounceProvider(announcer as never, { ...env, routedApp: () => true })
    expect(await failure(routed.call('IPFS_0_2', 'provide', [ROOT], ctx))).toBe('unavailable')
    const provider = createIpfsAnnounceProvider(announcer as never, env)
    expect(await failure(provider.call('IPFS_0_2', 'previewOpen', [ROOT], ctx))).toBe('unavailable')
    expect(await failure(provider.call('NAMES_0_1', 'provide', [ROOT], ctx))).toBe('unavailable')
    expect(await failure(provider.call('IPFS_0_1', 'provide', [ROOT], ctx))).toBe('unavailable')
    for (const fn of Object.values(announcer)) expect(fn).not.toHaveBeenCalled()
  })

  it('passes the module\'s vectors for its two groups, run through the real announcer with the check passing and the person saying yes', async () => {
    const module = OFFICIAL_MODULES.find((found) => found.code === 'IPFS_0_2')
    if (module === undefined) throw new Error('IPFS_0_2 is not an official module')
    const asked = { publish: module.groups['publish'], address: module.groups['address'] }
    expect(asked.publish?.coreAnswered).toBe(true)
    expect(asked.address?.coreAnswered).toBe(true)
    // The browser answers these groups itself, so conformance skips them; here they are run against the provider that does.
    const { coreAnswered: _publish, ...publish } = asked.publish ?? {}
    const { coreAnswered: _address, ...address } = asked.address ?? {}
    const open = { ...module, groups: { ...module.groups, publish, address } } as unknown as StandardModule
    const published = (answer: IpfsPublished): HostReplies['ipfs-publish'] => ({ ok: true, published: answer })
    const announcer = createAnnouncer({
      verifier: {
        verifierIpfsPins: async () => ({ ok: true, pins: [] }) as HostReplies['ipfs-pins'],
        verifierIpfsPublish: async (_caller, op) => op.op === 'provided' ? published({ op: 'provided', provided: [], reachable: true }) : published({ op: 'keys', keys: [] })
      },
      check: async () => ({ ok: true, via: 'clean', warnings: [] }),
      ask: async () => ({ response: PUBLISH, checkboxChecked: false, clicked: true }),
      relaySet: () => true,
      stats: new AnnounceStats(() => {}, () => true)
    })
    const provider = createIpfsAnnounceProvider(announcer, env)
    const report = await runConformance(open, async (fn, args) => await provider.call('IPFS_0_2', fn, [...args], ctx), { groups: ['publish', 'address'] })
    expect(report.failed).toEqual([])
    expect(report).toMatchObject({ ran: 6, passed: 6, skipped: 0 })
  })
})
