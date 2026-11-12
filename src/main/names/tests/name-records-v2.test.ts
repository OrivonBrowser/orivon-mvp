import { decodeFunctionData, encodeFunctionData, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { packetToBytes } from 'viem/ens'
import { describe, expect, it } from 'vitest'
import { encodeContenthash } from '../../../protocols/ens/contenthash-encode.js'
import { V2_RESOLVER_REFUSES_OWNER } from '../../../protocols/ens/manager.js'
import { ethEntries } from '../../../protocols/ens/tests/ens-chain-model.test-helpers.js'
import type { ResolverSpec, World } from '../../../protocols/ens/tests/ens-chain-model.test-helpers.js'
import { calldata, ME, NAME, NEW_ADDRESS, OLD_HASH, OTHER, RESOLVER, rig, signedChange } from './name-records-rig.js'
import type { Rig } from './name-records-rig.js'

const nameAbi = parseAbi(['function setContenthash(bytes dnsName, bytes hash)'])
const encoded = encodeContenthash(NEW_ADDRESS)
const NEW_HASH: Hex = encoded.ok ? toHex(encoded.bytes) : '0x'

interface Held { owner?: `0x${string}`, roles?: readonly `0x${string}`[], records?: Record<string, Hex>, fallback?: Hex | null }

/** A name on ENSv2 whose resolver is the permissioned one; once the transaction is mined the name has a record of its own holding the new hash. */
function onV2 (held: Held = {}): (mined: boolean) => World {
  return (mined) => {
    const spec: ResolverSpec = {
      kind: 'permissioned', roles: held.roles ?? [ME], records: mined ? { ...held.records, [NAME]: NEW_HASH } : held.records ?? {},
      ...(held.fallback === null ? {} : { fallback: held.fallback ?? OLD_HASH })
    }
    return { registries: ethEntries({ [NAME.split('.')[0] as string]: { owner: held.owner ?? ME, resolver: RESOLVER } }), resolvers: { [RESOLVER]: spec } }
  }
}

const set = async (r: Rig): Promise<Awaited<ReturnType<Rig['records']['setRecord']>>> => await r.records.setRecord(r.call, NAME, 'contenthash', NEW_ADDRESS)
const signs = (r: Rig): Rig['routed'] => r.routed.filter((one) => one.fn === 'signTransaction')
const sends = (r: Rig): Rig['routed'] => r.routed.filter((one) => one.fn === 'sendRawTransaction')
const rejection = async (promise: Promise<unknown>): Promise<{ code?: string, message?: string }> => {
  try {
    await promise
  } catch (error) {
    return error as { code?: string, message?: string }
  }
  throw new Error('it did not reject')
}

describe('changing where a name on ENSv2 points', () => {
  it('signs the resolver\'s setContenthash with the name written out, sends what was signed, and reads the name again from the block that holds it', async () => {
    const r = rig({}, { world: onV2() })
    const answer = await set(r)
    expect(answer).toMatchObject({ status: 'seen', value: NEW_ADDRESS, proven: true })
    const [signed] = signs(r)
    const data = (signed?.args[0] as { data: Uint8Array }).data
    const decoded = decodeFunctionData({ abi: nameAbi, data: toHex(data) })
    expect(decoded.args).toEqual([toHex(packetToBytes(NAME)), NEW_HASH])
    expect(toHex(data)).toBe(encodeFunctionData({ abi: nameAbi, functionName: 'setContenthash', args: [toHex(packetToBytes(NAME)), NEW_HASH] }))
    expect(sends(r)).toHaveLength(1)
    expect(r.stats.judgements()).toMatchObject({ registry: { v1: 0, v2: 1 }, entry: { own: 1 }, setter: { name: 1, node: 0 }, resolver: { direct: 1, mirrored: 0 } })
  })

  it('tells the wallet the name has no record of its own when it reads the default one, so the sheet can say its other records stop applying', async () => {
    const r = rig({}, { world: onV2() })
    await set(r)
    expect(r.held).toHaveLength(1)
    expect(r.held[0]).toMatchObject({ name: NAME, resolver: RESOLVER, previousProven: true, otherRecords: 'inherited' })
    expect(r.stats.judgements().records).toEqual({ inherited: 1, unknown: 0 })
  })

  it('tells the wallet nothing of other records when the name has a record of its own, or the resolver has no default one', async () => {
    const own = rig({}, { world: onV2({ records: { [NAME]: OLD_HASH } }) })
    await set(own)
    expect(own.held[0]).not.toHaveProperty('otherRecords')
    const none = rig({}, { world: onV2({ fallback: null }) })
    await set(none)
    expect(none.held[0]).not.toHaveProperty('otherRecords')
    expect(own.stats.judgements().records).toEqual({ inherited: 0, unknown: 0 })
  })

  it('signs for an account the resolver\'s roles let change the name, though it is not the owner', async () => {
    const r = rig({}, { world: onV2({ owner: OTHER, roles: [ME] }) })
    expect(await set(r)).toMatchObject({ status: 'seen' })
    expect(signs(r)).toHaveLength(1)
  })

  it('answers unavailable, in the words that say the resolver does not accept the owner, and signs nothing', async () => {
    const r = rig({}, { world: onV2({ roles: [] }) })
    expect(await rejection(set(r))).toMatchObject({ code: 'unavailable', message: V2_RESOLVER_REFUSES_OWNER })
    expect(signs(r)).toEqual([])
    expect(r.stats.judgements().unjudged).toMatchObject({ 'v2-refuses': 1 })
  })

  it('answers not-manager for an account that neither owns the name nor has a role on its resolver', async () => {
    const r = rig({}, { world: onV2({ owner: OTHER, roles: [OTHER] }) })
    expect(await set(r)).toEqual({ status: 'not-manager' })
    expect(signs(r)).toEqual([])
  })

  it('refuses to send a signature of any other call than the one it tried, the setter by node included', async () => {
    const r = rig({}, { world: onV2() })
    r.router.sign = async () => await signedChange(calldata(NEW_HASH))
    expect((await rejection(set(r))).code).toBe('unavailable')
    expect(sends(r)).toEqual([])
    expect(r.told.map((one) => one.outcome)).toEqual(['not-sent'])
  })
})
