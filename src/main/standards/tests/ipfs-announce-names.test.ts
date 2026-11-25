// The five functions of IPFS_0_3 the browser's own announcing provider answers (namePut, nameKept, nameUnkeep, keys, peerAddresses): each goes through the router to the announcer with
// the caller's own identity and the arguments the standard checked, in the groups the person grants, and IPFS_0_2 and IPFS_0_1 never held them.
import { describe, expect, it } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { Announcer } from '../../announce/announcer.js'
import type { BuiltinEnvironment } from '../builtin-providers/environment.js'
import { createIpfsAnnounceProvider } from '../builtin-providers/ipfs-announce.js'
import { createCallTracker } from '../call-tracker.js'
import { createStandardRouter, type ProviderTable } from '../standard-router.js'

const SITE = 'https://site.example'
const NAME = 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5'
const never = new AbortController().signal

/** An announcer that records each call it is given and answers with what the standard says the function answers. */
function recording (): { announcer: Announcer, calls: Array<{ fn: string, caller: string, args: unknown[] }> } {
  const calls: Array<{ fn: string, caller: string, args: unknown[] }> = []
  const note = <T>(fn: string, value: T) => async (call: { caller: string }, ...args: unknown[]): Promise<T> => { calls.push({ fn, caller: call.caller, args }); return value }
  const announcer = {
    namePut: note('namePut', { verdict: 'ok', sequence: 3, validUntil: 1_900_000_000_000, checked: 'network', put: 'done', peers: 1 }),
    nameKept: note('nameKept', []),
    nameUnkeep: note('nameUnkeep', true),
    keys: note('keys', []),
    peerAddresses: note('peerAddresses', { peer: 'peer', addresses: [] })
  } as unknown as Announcer
  return { announcer, calls }
}

function build () {
  const { announcer, calls } = recording()
  const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: SITE }), routedApp: () => false }
  const table: ProviderTable = { providersFor: () => [], coreFor: () => [createIpfsAnnounceProvider(announcer, env)] }
  const router = createStandardRouter({ registry: createStandardRegistry(OFFICIAL_MODULES).asView(), providers: table, now: Date.now, tracker: createCallTracker({ now: Date.now }) })
  const ask = async (code: string, fn: string, args: unknown[]): Promise<unknown> => await router.call({ ...topLevel(SITE, Date.now(), 10_000), code, fn, args }, never)
  return { ask, calls }
}

describe('the announcing provider answers the names a site keeps, its keys and its node\'s addresses', () => {
  it('hands each call to the announcer with the caller and the arguments, and the period only when one was named', async () => {
    const { ask, calls } = build()
    const record = new Uint8Array([1, 2, 3])
    await ask('IPFS_0_3', 'namePut', [NAME, record])
    await ask('IPFS_0_3', 'namePut', [NAME, record, { every: 3600 }])
    await ask('IPFS_0_3', 'nameKept', [])
    await ask('IPFS_0_3', 'nameUnkeep', [NAME])
    await ask('IPFS_0_3', 'keys', [])
    await ask('IPFS_0_3', 'peerAddresses', [])
    expect(calls.map(({ fn }) => fn)).toEqual(['namePut', 'namePut', 'nameKept', 'nameUnkeep', 'keys', 'peerAddresses'])
    expect(calls.every(({ caller }) => caller === SITE)).toBe(true)
    expect(calls[0]?.args).toEqual([NAME, record, undefined])
    expect(calls[1]?.args).toEqual([NAME, record, 3600])
    expect(calls[3]?.args).toEqual([NAME])
  })

  it('answers what the announcer answered, in the shape the standard gives', async () => {
    const { ask } = build()
    expect(await ask('IPFS_0_3', 'nameUnkeep', [NAME])).toBe(true)
    expect(await ask('IPFS_0_3', 'peerAddresses', [])).toEqual({ peer: 'peer', addresses: [] })
    expect(await ask('IPFS_0_3', 'namePut', [NAME, new Uint8Array(3)])).toMatchObject({ verdict: 'ok', put: 'done' })
  })

  it('refuses a period out of range, a name that is no text and a record that is no bytes before the announcer is asked', async () => {
    const { ask, calls } = build()
    for (const args of [[NAME, new Uint8Array(3), { every: 60 }], [NAME, new Uint8Array(3), { every: 90_000 }], [5, new Uint8Array(3)], [NAME, 'text'], [NAME, new Uint8Array(10 * 1024 + 1)]]) {
      await expect(ask('IPFS_0_3', 'namePut', args), JSON.stringify(args)).rejects.toMatchObject({ code: 'invalid' })
    }
    expect(calls).toEqual([])
  })

  it('are no functions of IPFS_0_2 or IPFS_0_1', async () => {
    const { ask, calls } = build()
    for (const code of ['IPFS_0_1', 'IPFS_0_2']) {
      for (const [fn, args] of [['namePut', [NAME, new Uint8Array(3)]], ['nameKept', []], ['nameUnkeep', [NAME]], ['keys', []], ['peerAddresses', []]] as const) {
        await expect(ask(code, fn, [...args]), `${code} ${fn}`).rejects.toMatchObject({ code: 'invalid' })
      }
    }
    expect(calls).toEqual([])
  })
})
