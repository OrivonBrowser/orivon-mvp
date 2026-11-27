import { describe, expect, it, vi } from 'vitest'
import { CANNOT_KEEP_WORDS, NODE_BUSY_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NOT_ON_NETWORK_WORDS, NO_NODE_WORDS, SPACE_FULL_WORDS } from '../../../protocols/verifier-host/keep-words.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createIpfsProvider } from '../builtin-providers/ipfs.js'
import { ImportBook } from '../builtin-providers/ipfs-imports.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://site.example'
const NOW = 1_000_000
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: () => ({ caller: SITE }), routedApp: () => false }
const CID = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const ROUTER_WORDS = 'no provider can answer this call now'

const failed = (failure: 'unavailable' | 'limit' | 'not-found' | 'refused', reason: string): { ok: false, failure: typeof failure, reason: string } => ({ ok: false, failure, reason })

/** A provider whose node answers every request with `reply`. */
function providerOf (reply: unknown): { call: (fn: string, args: unknown[]) => Promise<unknown> } {
  const answer = vi.fn(async () => reply)
  const verifier = { verifierIpfsAdd: answer, verifierIpfsPin: answer, verifierIpfsPins: answer } as unknown as BuiltinVerifier
  const provider = createIpfsProvider(verifier, env, new ImportBook({ log: () => undefined }))
  return { call: async (fn, args) => await provider.call('IPFS_0_2', fn, args, ctx) }
}

async function told (promise: Promise<unknown>): Promise<{ code: string, message: string } | 'resolved'> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
}

const CALLS: ReadonlyArray<readonly [string, unknown[]]> = [['add', [new Uint8Array([1])]], ['pin', [CID]], ['unpin', [CID]], ['pins', []]]

describe('what a page is told when the node cannot keep what it asked', () => {
  it.each(CALLS)('%s passes on the words of why: no node, a full space, a node that is down, a node that failed, a node busy, content it cannot check', async (fn, args) => {
    for (const words of [NO_NODE_WORDS, SPACE_FULL_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NODE_BUSY_WORDS, CANNOT_KEEP_WORDS]) {
      expect(await told(providerOf(failed('unavailable', words)).call(fn, args))).toEqual({ code: 'unavailable', message: words })
    }
  })

  it.each(CALLS)('%s tells the tail of a node that is down no further than the words that begin it', async (fn, args) => {
    expect(await told(providerOf(failed('unavailable', `${NODE_DOWN_WORDS}: connect ECONNREFUSED 127.0.0.1:4001`)).call(fn, args))).toEqual({ code: 'unavailable', message: NODE_DOWN_WORDS })
  })

  it.each(CALLS)('%s gives any other reason the one wording of every unavailable', async (fn, args) => {
    expect(await told(providerOf(failed('unavailable', 'the node answered 503 to the content')).call(fn, args))).toEqual({ code: 'unavailable', message: ROUTER_WORDS })
  })

  it('tells a pin of content the node could not fetch what it could not do, though the node answered not found', async () => {
    expect(await told(providerOf(failed('not-found', NOT_ON_NETWORK_WORDS)).call('pin', [CID]))).toEqual({ code: 'unavailable', message: NOT_ON_NETWORK_WORDS })
  })

  it('does not let the words pass under another code', async () => {
    expect(await told(providerOf(failed('limit', SPACE_FULL_WORDS)).call('pin', [CID]))).toEqual({ code: 'limit', message: 'the answer is over the limit' })
  })
})
