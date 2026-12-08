import { describe, expect, it, vi } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createIpfsProvider } from '../builtin-providers/ipfs.js'
import { createSwarmProvider } from '../builtin-providers/swarm.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://site.example'
const NOW = 1_000_000
const NAME = 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const REFERENCE = 'ab'.repeat(32)
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: () => false }

type Verifier = { [K in keyof BuiltinVerifier]: ReturnType<typeof vi.fn> & BuiltinVerifier[K] }

function verifierOf (overrides: Partial<BuiltinVerifier> = {}): Verifier {
  const unused = (): never => { throw new Error('unexpected request') }
  return {
    verifierIpfsGet: vi.fn(unused), verifierSwarmGet: vi.fn(unused), verifierIpnsGet: vi.fn(unused), verifierIpnsResolve: vi.fn(unused), verifierSwarmFeedGet: vi.fn(unused), ...overrides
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

const gone = (failure: 'unverifiable' | 'unavailable' | 'refused' | 'limit' | 'not-found'): { ok: false, failure: typeof failure, reason: string } => ({ ok: false, failure, reason: 'a reason the page never sees' })

describe('IPFS_0_3 reading an IPNS name over the built-in node', () => {
  it('asks the host for the file of the name in the caller\'s own space and hands the page its bytes', async () => {
    const verifier = verifierOf({ verifierIpnsGet: vi.fn(async (): Promise<HostReplies['ipns-get']> => ({ ok: true, bytes: new Uint8Array([7, 8]) })) })
    const answer = await createIpfsProvider(verifier, env).call('IPFS_0_3', 'nameGet', [NAME, 'deep/note.txt'], ctx)
    expect(answer).toEqual(new Uint8Array([7, 8]))
    expect(verifier.verifierIpnsGet).toHaveBeenCalledOnce()
    expect(verifier.verifierIpnsGet.mock.calls[0]?.slice(0, 4)).toEqual([SITE, NAME, 'deep/note.txt', 4 * 1024 * 1024])
  })

  it('answers the content id and the sequence of the record, and leaves the sequence out when the host has none to give', async () => {
    const verifier = verifierOf({ verifierIpnsResolve: vi.fn(async (): Promise<HostReplies['ipns-resolve']> => ({ ok: true, cid: CID, sequence: 4 })) })
    const provider = createIpfsProvider(verifier, env)
    expect(await provider.call('IPFS_0_3', 'resolve', [NAME], ctx)).toEqual({ cid: CID, sequence: 4 })
    verifier.verifierIpnsResolve.mockResolvedValueOnce({ ok: true, cid: CID })
    expect(await provider.call('IPFS_0_3', 'resolve', [NAME], ctx)).toEqual({ cid: CID })
  })

  it('tells the page a name it refused is invalid, a record or a file it could not trust or reach is unavailable, and a file too large is over the limit, and none of the host\'s words', async () => {
    const provider = (reply: unknown) => createIpfsProvider(verifierOf({ verifierIpnsGet: vi.fn(async () => reply as never), verifierIpnsResolve: vi.fn(async () => reply as never) }), env)
    for (const fn of ['nameGet', 'resolve']) {
      expect(await failure(provider(gone('refused')).call('IPFS_0_3', fn, [NAME], ctx)), fn).toBe('invalid')
      expect(await failure(provider(gone('unverifiable')).call('IPFS_0_3', fn, [NAME], ctx)), fn).toBe('unavailable')
      expect(await failure(provider(gone('unavailable')).call('IPFS_0_3', fn, [NAME], ctx)), fn).toBe('unavailable')
      expect(await failure(provider(gone('not-found')).call('IPFS_0_3', fn, [NAME], ctx)), fn).toBe('unavailable')
    }
    expect(await failure(provider(gone('limit')).call('IPFS_0_3', 'nameGet', [NAME], ctx))).toBe('limit')
  })

  it('does not answer the name reads for the earlier versions of the code, whose functions are fixed', async () => {
    const verifier = verifierOf()
    const provider = createIpfsProvider(verifier, env)
    for (const code of ['IPFS_0_1', 'IPFS_0_2']) {
      for (const fn of ['nameGet', 'resolve']) expect(await failure(provider.call(code, fn, [NAME], ctx)), `${code} ${fn}`).toBe('unavailable')
    }
    expect(verifier.verifierIpnsGet).not.toHaveBeenCalled()
    expect(verifier.verifierIpnsResolve).not.toHaveBeenCalled()
  })

  it('offers all three codes', () => {
    expect(createIpfsProvider(verifierOf(), env).codes).toEqual(['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'])
  })
})

describe('SWARM_0_3 reading the newest update of a feed over the built-in node', () => {
  it('asks the host for the file of the feed in the caller\'s own space and hands the page its bytes', async () => {
    const verifier = verifierOf({ verifierSwarmFeedGet: vi.fn(async (): Promise<HostReplies['swarm-feed-get']> => ({ ok: true, bytes: new Uint8Array([1, 2, 3]) })) })
    expect(await createSwarmProvider(verifier, env).call('SWARM_0_3', 'feedGet', [REFERENCE, 'data.txt'], ctx)).toEqual(new Uint8Array([1, 2, 3]))
    expect(verifier.verifierSwarmFeedGet.mock.calls[0]?.slice(0, 4)).toEqual([SITE, REFERENCE, 'data.txt', 4 * 1024 * 1024])
    expect(verifier.verifierSwarmGet).not.toHaveBeenCalled()
  })

  it('tells the page a reference the host refused is invalid, and one it could not verify or reach is unavailable', async () => {
    const provider = (reply: unknown) => createSwarmProvider(verifierOf({ verifierSwarmFeedGet: vi.fn(async () => reply as never) }), env)
    expect(await failure(provider(gone('refused')).call('SWARM_0_3', 'feedGet', [REFERENCE], ctx))).toBe('invalid')
    expect(await failure(provider(gone('unverifiable')).call('SWARM_0_3', 'feedGet', [REFERENCE], ctx))).toBe('unavailable')
    expect(await failure(provider(gone('unavailable')).call('SWARM_0_3', 'feedGet', [REFERENCE], ctx))).toBe('unavailable')
    expect(await failure(provider(gone('limit')).call('SWARM_0_3', 'feedGet', [REFERENCE], ctx))).toBe('limit')
  })

  it('does not answer feedGet for the earlier versions of the code, and answers get as before', async () => {
    const verifier = verifierOf({ verifierSwarmGet: vi.fn(async (): Promise<HostReplies['swarm-get']> => ({ ok: true, bytes: new Uint8Array([9]) })) })
    const provider = createSwarmProvider(verifier, env)
    for (const code of ['SWARM_0_1', 'SWARM_0_2']) expect(await failure(provider.call(code, 'feedGet', [REFERENCE], ctx)), code).toBe('unavailable')
    expect(verifier.verifierSwarmFeedGet).not.toHaveBeenCalled()
    expect(await provider.call('SWARM_0_3', 'get', [REFERENCE], ctx)).toEqual(new Uint8Array([9]))
    expect(provider.groups).toEqual({ SWARM_0_2: ['read'], SWARM_0_3: ['read'] })
  })
})
