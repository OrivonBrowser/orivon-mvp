import { CID } from 'multiformats/cid'
import { describe, expect, it } from 'vitest'
import { carOf } from '../../../protocols/ipfs/car-write.js'
import type { InspectAsk, InspectFolderAsk, InspectFolderOutcome, InspectOutcome } from '../../preview/preview-ports.js'
import type { BuiltinEnvironment } from '../builtin-providers/environment.js'
import { createIpfsPreviewProvider } from '../builtin-providers/ipfs-preview.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://site.example'
const NOW = 1_000_000
const signal = new AbortController().signal
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal }
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

const RESULT = { status: 'loaded', title: 'T', errors: [], console: [], loads: [], omitted: 0, text: 'hi', textCut: false } as const

function inspectorOf (outcome: InspectOutcome | undefined) {
  const asked: InspectAsk[] = []
  const env: BuiltinEnvironment = {
    now: () => NOW,
    partiesOf: (context) => context === ctx ? { caller: SITE, sender: 9 } : undefined,
    routedApp: () => false,
    ...(outcome !== undefined && { inspections: async (ask: InspectAsk) => { asked.push(ask); return outcome } })
  }
  const provider = createIpfsPreviewProvider(env)
  return { call: async (args: unknown[], context = ctx) => await provider.call('IPFS_0_2', 'previewInspect', args, context), asked, provider }
}

describe('IPFS_0_2 previewInspect over the browser\'s own preview provider', () => {
  it('asks to run the folder for the caller with its route, its page and the time the call has left, and answers what it came to', async () => {
    const { call, asked } = inspectorOf({ ok: true, result: RESULT })
    expect(await call([ROOT, { path: 'about.html', fullPage: true }])).toBe(RESULT)
    expect(asked[0]).toMatchObject({ cid: ROOT, caller: SITE, origin: SITE, sender: 9, ms: 20_000, plan: { path: 'about.html', width: 1280, height: 800, fullPage: true, settleMs: 1500 } })
    expect(asked[0]?.signal).toBe(signal)
  })

  it('names the content id the way the node does, and takes the options as optional', async () => {
    const { call, asked } = inspectorOf({ ok: true, result: RESULT })
    await call(['QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'])
    expect(asked[0]?.cid).toBe('bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34')
    expect(asked[0]?.plan).toEqual({ path: undefined, width: 1280, height: 800, fullPage: false, settleMs: 1500 })
  })

  it('refuses text that is no content id and options that break a bound, before anything runs', async () => {
    const { call, asked } = inspectorOf({ ok: true, result: RESULT })
    for (const bad of ['not a content id', '', 42, null, undefined, {}, [ROOT], 'b' + 'a'.repeat(70)]) expect(await failure(call([bad])), String(bad)).toBe('invalid')
    for (const options of [{ width: 5000 }, { fullPage: 'yes' }, { path: 'a//b' }, { other: 1 }, 7]) expect(await failure(call([ROOT, options])), JSON.stringify(options)).toBe('invalid')
    expect(asked).toHaveLength(0)
  })

  it('answers a folder the caller does not keep as invalid, a limit as limit, and a view that could not be had as unavailable', async () => {
    expect(await failure(inspectorOf({ ok: false, why: 'not-kept' }).call([ROOT]))).toBe('invalid')
    expect(await failure(inspectorOf({ ok: false, why: 'limit' }).call([ROOT]))).toBe('limit')
    expect(await failure(inspectorOf({ ok: false, why: 'unavailable' }).call([ROOT]))).toBe('unavailable')
    expect(await failure(inspectorOf({ ok: false, why: 'failed', failure: 'unavailable' }).call([ROOT]))).toBe('unavailable')
    expect(await failure(inspectorOf({ ok: false, why: 'failed', failure: 'refused' }).call([ROOT]))).toBe('invalid')
  })

  it('is unavailable where the browser runs no folders, for a call the router did not hand out, and for a routed app', async () => {
    expect(await failure(inspectorOf(undefined).call([ROOT]))).toBe('unavailable')
    const { call, asked } = inspectorOf({ ok: true, result: RESULT })
    expect(await failure(call([ROOT], { depth: 1, deadlineAt: NOW + 20_000, signal }))).toBe('unavailable')
    const routed = createIpfsPreviewProvider({ now: () => NOW, partiesOf: () => ({ caller: SITE, sender: 9 }), routedApp: () => true, inspections: async () => ({ ok: true, result: RESULT }) })
    expect(await failure(routed.call('IPFS_0_2', 'previewInspect', [ROOT], ctx))).toBe('unavailable')
    expect(asked).toHaveLength(0)
  })

  it('declares the inspect group of IPFS_0_2 and IPFS_0_3 and no other, and answers no previewOpen: a preview is the integration\'s', async () => {
    const { provider, call } = inspectorOf({ ok: true, result: RESULT })
    expect(provider.codes).toEqual(['IPFS_0_2', 'IPFS_0_3'])
    expect(provider.groups).toEqual({ IPFS_0_2: ['inspect'], IPFS_0_3: ['inspect'] })
    for (const code of ['IPFS_0_2', 'IPFS_0_3']) expect(await failure(provider.call(code, 'previewOpen', [ROOT], ctx)), code).toBe('unavailable')
    expect(await failure(call([ROOT]))).toBe('resolved')
  })
})

/** A CAR that starts as a CAR does: its header names one root, which is all the provider reads of it. */
const CAR = carOf([CID.parse(ROOT)], [])

function folderInspectorOf (outcome: InspectFolderOutcome | undefined) {
  const asked: InspectFolderAsk[] = []
  const env: BuiltinEnvironment = {
    now: () => NOW,
    partiesOf: (context) => context === ctx ? { caller: SITE, sender: 9 } : undefined,
    routedApp: () => false,
    ...(outcome !== undefined && { folderInspections: async (ask: InspectFolderAsk) => { asked.push(ask); return outcome } })
  }
  const provider = createIpfsPreviewProvider(env)
  return { call: async (args: unknown[], context = ctx) => await provider.call('IPFS_0_2', 'previewInspectFolder', args, context), asked }
}

describe('IPFS_0_2 previewInspectFolder over the browser\'s own preview provider', () => {
  it('hands the folder to the browser for the caller with its route, its page and the time the call has left, and answers what it came to', async () => {
    const { call, asked } = folderInspectorOf({ ok: true, result: RESULT })
    expect(await call([CAR, { path: 'about.html', width: 640 }])).toBe(RESULT)
    expect(asked[0]).toMatchObject({ caller: SITE, origin: SITE, sender: 9, ms: 20_000, plan: { path: 'about.html', width: 640, height: 800, fullPage: false, settleMs: 1500 } })
    expect(asked[0]?.car).toBe(CAR)
    expect(asked[0]?.signal).toBe(signal)
    await call([CAR])
    expect(asked[1]?.plan).toEqual({ path: undefined, width: 1280, height: 800, fullPage: false, settleMs: 1500 })
  })

  it('refuses what is no CAR, a CAR of no bytes or past the bound, and options that break a bound, before anything runs', async () => {
    const { call, asked } = folderInspectorOf({ ok: true, result: RESULT })
    for (const bad of [ROOT, 42, null, undefined, [1, 2, 3], new Uint8Array(0), Uint8Array.from([1, 2, 3, 4, 5]), new Uint8Array(983_041)]) expect(await failure(call([bad])), String(bad)).toBe('invalid')
    for (const options of [{ width: 5000 }, { fullPage: 'yes' }, { path: 'a//b' }, { other: 1 }, 7]) expect(await failure(call([CAR, options])), JSON.stringify(options)).toBe('invalid')
    expect(asked).toHaveLength(0)
  })

  it('refuses bytes that do not begin as a CAR even where the browser runs no folders, so the module\'s vector holds for any provider', async () => {
    expect(await failure(folderInspectorOf(undefined).call([Uint8Array.from([1, 2, 3, 4, 5])]))).toBe('invalid')
  })

  it('answers a CAR the browser would not run as invalid, a limit as limit, and a view that could not be had as unavailable', async () => {
    expect(await failure(folderInspectorOf({ ok: false, why: 'invalid' }).call([CAR]))).toBe('invalid')
    expect(await failure(folderInspectorOf({ ok: false, why: 'limit' }).call([CAR]))).toBe('limit')
    expect(await failure(folderInspectorOf({ ok: false, why: 'unavailable' }).call([CAR]))).toBe('unavailable')
  })

  it('is unavailable where the browser runs no folders, for a call the router did not hand out, and for a routed app', async () => {
    expect(await failure(folderInspectorOf(undefined).call([CAR]))).toBe('unavailable')
    const { call, asked } = folderInspectorOf({ ok: true, result: RESULT })
    expect(await failure(call([CAR], { depth: 1, deadlineAt: NOW + 20_000, signal }))).toBe('unavailable')
    const routed = createIpfsPreviewProvider({ now: () => NOW, partiesOf: () => ({ caller: SITE, sender: 9 }), routedApp: () => true, folderInspections: async () => ({ ok: true, result: RESULT }) })
    expect(await failure(routed.call('IPFS_0_2', 'previewInspectFolder', [CAR], ctx))).toBe('unavailable')
    expect(asked).toHaveLength(0)
  })
})
