import { describe, expect, it, vi } from 'vitest'
import { runConformance } from '../../../standards/conformance.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { kit } from '../../../packages/swarm/main/publishing/tests/kit.js'
import type { SwarmPublisher } from '../../../packages/swarm/publisher/ports.js'
import type { BuiltinEnvironment } from '../builtin-providers/environment.js'
import { OLD_UPLOAD_WORDS } from '../../../packages/swarm/main/index.js'
import { createSwarmPublishProvider, SWARM_PUBLISH_PROVIDER_ID } from '../builtin-providers/swarm-publish.js'
import { wordsSaid } from '../failure-words.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://site.example'
const NOW = 1_000_000
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const REFERENCE = 'cd'.repeat(32)
const signal = new AbortController().signal
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE, sender: 9 } : undefined, routedApp: () => false }

function publisherOf (): { [K in keyof SwarmPublisher]: ReturnType<typeof vi.fn> } {
  return {
    feedCreate: vi.fn(async () => ({ owner: 'a'.repeat(40), topic: 'b'.repeat(64), manifest: REFERENCE, sealed: true })),
    feedUpdate: vi.fn(async () => ({ owner: 'a'.repeat(40), index: 0 })),
    batches: vi.fn(async () => [])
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

describe('SWARM_0_2 publishing over the browser\'s own provider', () => {
  it('is a provider of the publish group of SWARM_0_2 and of nothing else, and the read provider leaves that group to it', () => {
    const provider = createSwarmPublishProvider(publisherOf() as never, env)
    expect(provider.id).toBe(SWARM_PUBLISH_PROVIDER_ID)
    expect(provider.codes).toEqual(['SWARM_0_2', 'SWARM_0_3'])
    expect(provider.groups).toEqual({ SWARM_0_2: ['publish'], SWARM_0_3: ['publish'] })
  })

  it('hands each call to the publisher for the caller that made it, with its page, its tab, the time it has left and its end of interest', async () => {
    const publisher = publisherOf()
    const provider = createSwarmPublishProvider(publisher as never, env)
    const call = { caller: SITE, origin: SITE, sender: 9, ms: 20_000, signal }
    // The old upload by IPFS content id is not answered by the publisher: no address of IPFS content ever goes to Swarm.
    expect(await failure(provider.call('SWARM_0_2', 'upload', [CID], ctx))).toBe('unavailable')
    // It says where to go in words the router tells the asker, never in the router's one wording of the code; text that is no content id is refused as before.
    expect(wordsSaid(await provider.call('SWARM_0_3', 'upload', [CID], ctx).catch((error: unknown) => error))).toBe(OLD_UPLOAD_WORDS)
    expect(await failure(provider.call('SWARM_0_2', 'upload', ['not a content id'], ctx))).toBe('invalid')
    for (const fn of Object.values(publisher)) expect(fn).not.toHaveBeenCalled()
    await provider.call('SWARM_0_2', 'feedCreate', ['site'], ctx)
    expect(publisher['feedCreate']).toHaveBeenCalledWith(call, 'site')
    await provider.call('SWARM_0_2', 'feedUpdate', ['site', REFERENCE], ctx)
    expect(publisher['feedUpdate']).toHaveBeenCalledWith(call, 'site', REFERENCE)
    expect(await provider.call('SWARM_0_2', 'batches', [], ctx)).toEqual([])
    expect(publisher['batches']).toHaveBeenCalledWith(call)
  })

  it('answers unavailable for a routed app, a function it does not have and a code that is not SWARM_0_2, and asks the publisher nothing', async () => {
    const publisher = publisherOf()
    const routed = createSwarmPublishProvider(publisher as never, { ...env, routedApp: () => true })
    expect(await failure(routed.call('SWARM_0_2', 'upload', [CID], ctx))).toBe('unavailable')
    const provider = createSwarmPublishProvider(publisher as never, env)
    expect(await failure(provider.call('SWARM_0_2', 'get', [REFERENCE], ctx))).toBe('unavailable')
    expect(await failure(provider.call('IPFS_0_2', 'upload', [CID], ctx))).toBe('unavailable')
    for (const fn of Object.values(publisher)) expect(fn).not.toHaveBeenCalled()
  })

  it('passes the module\'s vectors for its publish group, run through the real publisher with the check passing and the person saying yes', async () => {
    const module = OFFICIAL_MODULES.find((found) => found.code === 'SWARM_0_2')
    if (module === undefined) throw new Error('SWARM_0_2 is not an official module')
    expect(module.groups['publish']?.coreAnswered).toBe(true)
    // The browser answers this group itself, so conformance skips it; here it is run against the provider that does.
    const { coreAnswered: _core, ...publish } = module.groups['publish'] ?? {}
    const open = { ...module, groups: { ...module.groups, publish } } as unknown as StandardModule
    const provider = createSwarmPublishProvider(kit().publisher, env)
    const report = await runConformance(open, async (fn, args) => await provider.call('SWARM_0_2', fn, [...args], ctx), { groups: ['publish'] })
    expect(report.failed).toEqual([])
    expect(report).toMatchObject({ ran: 5, passed: 5, skipped: 0 })
  })
})
