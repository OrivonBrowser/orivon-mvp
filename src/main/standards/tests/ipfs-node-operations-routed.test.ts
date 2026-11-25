// Every function IPFS_0_3 gained for a site's own node (block, providers, nameRecord, namePut, nameKept, nameUnkeep, keys, peerAddresses) has a built-in provider: the router hands each call
// to the node's provider (the reads) or to the announcing provider (the names and the addresses), never answering `unavailable` for want of one, and IPFS_0_2 and IPFS_0_1 never held any of them.
// What each provider answers is in `ipfs-node-reads-provider.test.ts` and `ipfs-announce-names.test.ts`.
import { describe, expect, it } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { Announcer } from '../../announce/announcer.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createIpfsProvider } from '../builtin-providers/ipfs.js'
import { createIpfsAnnounceProvider } from '../builtin-providers/ipfs-announce.js'
import { createCallTracker } from '../call-tracker.js'
import { createStandardRouter, type ProviderTable } from '../standard-router.js'

const SITE = 'https://site.example'
const CID = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
const NAME = 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5'
const never = new AbortController().signal

/** The functions the announcing provider answers, with arguments that fit their shape, so each call reaches the provider. */
const NAMES: ReadonlyArray<readonly [string, unknown[]]> = [
  ['namePut', [NAME, new Uint8Array(10)]], ['namePut', [NAME, new Uint8Array(10), { every: 3600 }]], ['nameKept', []], ['nameUnkeep', [NAME]], ['keys', []], ['peerAddresses', []]
]
/** The reads the node's provider answers. */
const READS: ReadonlyArray<readonly [string, unknown[]]> = [['block', [CID]], ['block', [CID, { network: true }]], ['providers', [CID]], ['providers', [CID, { timeoutMs: 1000, max: 1 }]], ['nameRecord', [NAME]]]
const ADDED: ReadonlyArray<readonly [string, unknown[]]> = [...READS, ...NAMES]

/** An object that records every member asked of it and answers each with a function that fails: the node and the announcer, so what a call asked of them is what it reached. */
function untouched (): { object: never, touched: string[] } {
  const touched: string[] = []
  const object = new Proxy({}, {
    get: (_target, name) => {
      if (typeof name === 'symbol') return undefined
      return () => { touched.push(name); throw new Error(`${name} was asked of an object that answers nothing`) }
    }
  })
  return { object: object as never, touched }
}

function build () {
  const node = untouched()
  const announcer = untouched()
  const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: SITE }), routedApp: () => false }
  const table: ProviderTable = {
    providersFor: () => [createIpfsProvider(node.object as BuiltinVerifier, env)],
    coreFor: () => [createIpfsAnnounceProvider(announcer.object as Announcer, env)]
  }
  const router = createStandardRouter({ registry: createStandardRegistry(OFFICIAL_MODULES).asView(), providers: table, now: Date.now, tracker: createCallTracker({ now: Date.now }) })
  const ask = (code: string, fn: string, args: unknown[]) => router.call({ ...topLevel(SITE, Date.now(), 10_000), code, fn, args }, never)
  return { ask, node, announcer }
}

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('the operations a node offers', () => {
  it('reach the provider that answers each, never ending at the router for want of one', async () => {
    const { ask, node, announcer } = build()
    for (const [fn, args] of READS) {
      const before = node.touched.length
      await failure(ask('IPFS_0_3', fn, args))
      expect(node.touched.length, fn).toBeGreaterThan(before)
    }
    expect(announcer.touched).toEqual([])
    for (const [fn, args] of NAMES) {
      const before = announcer.touched.length
      await failure(ask('IPFS_0_3', fn, args))
      expect(announcer.touched.length, fn).toBeGreaterThan(before)
    }
  })

  it('are no function of IPFS_0_2 or IPFS_0_1, which refuse each as not theirs before any provider is asked', async () => {
    const { ask, node, announcer } = build()
    for (const code of ['IPFS_0_1', 'IPFS_0_2']) {
      for (const [fn, args] of ADDED) expect(await failure(ask(code, fn, args)), `${code} ${fn}`).toBe('invalid')
    }
    expect(node.touched).toEqual([])
    expect(announcer.touched).toEqual([])
  })

  it('end as invalid, before any provider is asked, when the arguments do not fit the standard', async () => {
    const { ask, node, announcer } = build()
    for (const [fn, args] of [['block', ['not even close', 5]], ['providers', [CID, { max: 0 }]], ['nameRecord', []], ['namePut', [NAME, new Uint8Array(10), { every: 10 }]], ['nameUnkeep', []], ['keys', [1]]] as const) {
      expect(await failure(ask('IPFS_0_3', fn, [...args])), fn).toBe('invalid')
    }
    expect(node.touched).toEqual([])
    expect(announcer.touched).toEqual([])
  })
})
