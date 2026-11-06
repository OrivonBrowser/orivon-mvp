import { describe, expect, it, vi } from 'vitest'
import type { PreviewAsk, PreviewOpener, PreviewOutcome } from '../../preview/preview-ports.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createIpfsProvider } from '../builtin-providers/ipfs.js'
import { ImportBook } from '../builtin-providers/ipfs-imports.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://site.example'
const NOW = 1_000_000
const signal = new AbortController().signal
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal }
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'

function providerOf (outcome: PreviewOutcome | undefined, over: Partial<BuiltinEnvironment> = {}) {
  const asked: PreviewAsk[] = []
  const previews: PreviewOpener | undefined = outcome === undefined ? undefined : async (ask) => { asked.push(ask); return outcome }
  const env: BuiltinEnvironment = {
    now: () => NOW,
    partiesOf: (context) => context === ctx ? { caller: SITE, sender: 9 } : undefined,
    routedApp: () => false,
    ...(previews !== undefined && { previews }),
    ...over
  }
  const unused = vi.fn((): never => { throw new Error('unexpected request') })
  const verifier = { verifierEthRpc: unused, verifierIpfsGet: unused, verifierIpfsAdd: unused, verifierIpfsImport: unused, verifierIpfsPin: unused, verifierIpfsPins: unused, verifierSwarmGet: unused, verifierNameRecords: unused, verifierRecordFetch: unused } as unknown as BuiltinVerifier
  const provider = createIpfsProvider(verifier, env, new ImportBook({ log: () => {} }))
  return { call: async (args: unknown[], code = 'IPFS_0_2', context = ctx) => await provider.call(code, 'previewOpen', args, context), asked, unused }
}

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('IPFS_0_2 previewOpen over the built-in preview', () => {
  it('asks to show the folder for the caller, with its route, its page and the time the call has left, and answers true', async () => {
    const { call, asked } = providerOf({ ok: true })
    expect(await call([ROOT])).toBe(true)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ cid: ROOT, caller: SITE, origin: SITE, sender: 9, ms: 20_000 })
    expect(asked[0]?.signal).toBe(signal)
  })

  it('names the content id the way the node does, whatever form it came in', async () => {
    const { call, asked } = providerOf({ ok: true })
    await call(['QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'])
    expect(asked[0]?.cid).toBe('bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34')
  })

  it('refuses text that is no content id, and anything that is not text, before the preview is asked', async () => {
    const { call, asked } = providerOf({ ok: true })
    for (const bad of ['not a content id', '', 'ipfs://' + ROOT, 42, null, undefined, {}, [ROOT]]) {
      expect(await failure(call([bad])), String(bad)).toBe('invalid')
    }
    // A content id longer than a host name's label can be is no preview's address.
    expect(await failure(call(['b' + 'a'.repeat(70)]))).toBe('invalid')
    expect(asked).toHaveLength(0)
  })

  it('answers a folder the caller does not keep as invalid, the answer for one never imported', async () => {
    const { call } = providerOf({ ok: false, why: 'not-kept' })
    expect(await failure(call([ROOT]))).toBe('invalid')
  })

  it('answers a preview limit as limit, no window as unavailable, and a failure of the node side as the other calls do', async () => {
    expect(await failure(providerOf({ ok: false, why: 'limit' }).call([ROOT]))).toBe('limit')
    expect(await failure(providerOf({ ok: false, why: 'no-window' }).call([ROOT]))).toBe('unavailable')
    expect(await failure(providerOf({ ok: false, why: 'failed', failure: 'unavailable' }).call([ROOT]))).toBe('unavailable')
    expect(await failure(providerOf({ ok: false, why: 'failed', failure: 'refused' }).call([ROOT]))).toBe('invalid')
  })

  it('is unavailable where the browser has no previews, and in IPFS_0_1, which has no such function', async () => {
    expect(await failure(providerOf(undefined).call([ROOT]))).toBe('unavailable')
    expect(await failure(providerOf({ ok: true }).call([ROOT], 'IPFS_0_1'))).toBe('unavailable')
  })

  it('refuses text that is no content id as invalid even where the browser has no previews, so the module\'s vector holds for any provider', async () => {
    expect(await failure(providerOf(undefined).call(['not a content id']))).toBe('invalid')
    expect(await failure(providerOf(undefined).call([42]))).toBe('invalid')
  })

  it('is unavailable for a call the router did not hand out, and for a routed app, whose reads must not leave from this computer', async () => {
    const { call, asked } = providerOf({ ok: true })
    expect(await failure(call([ROOT], 'IPFS_0_2', { depth: 1, deadlineAt: NOW + 20_000, signal }))).toBe('unavailable')
    const routed = providerOf({ ok: true }, { routedApp: () => true })
    expect(await failure(routed.call([ROOT]))).toBe('unavailable')
    expect(asked).toHaveLength(0)
    expect(routed.asked).toHaveLength(0)
  })
})
