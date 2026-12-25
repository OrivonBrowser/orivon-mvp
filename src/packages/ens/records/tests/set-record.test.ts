import { bytesToHex, hexToBytes, serializeTransaction } from 'viem'
import type { Address, Hex } from 'viem'
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { setContenthashCall } from '../manager.js'
import { KEYS_GROUPS, SEND_GROUPS, setRecord } from '../set-record.js'
import type { SetRecordDeps } from '../set-record.js'
import { LEGACY, ME, MIRROR, OTHER, chainRead, ethEntries, labelOf } from '../../integration/tests/ens-chain-model.test-helpers.js'
import type { World } from '../../integration/tests/ens-chain-model.test-helpers.js'

// A change of a record through the person's wallet: who may change the name is judged from the chain, the call is signed as an ordinary call of a declared contract, and what was
// signed must be what was asked for before it is sent.

const NAME = 'garden.eth'
const NEW_HASH: Hex = '0xe501017200'
const OLD_HASH: Hex = '0xe3010170122000000000000000000000000000000000000000000000000000000000000000'
const NEW_ADDRESS = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

const world: World = {
  v1: { [NAME]: { owner: ME, resolver: LEGACY } },
  registries: ethEntries({ [labelOf(NAME)]: { resolver: MIRROR } }),
  resolvers: { [MIRROR]: { kind: 'mirror' }, [LEGACY]: { kind: 'legacy', hashes: { [NAME]: OLD_HASH } } }
}

/** The nodes handle of a call asked with proof, over the model of the chain. */
function nodesOver (): Record<string, (...args: unknown[]) => Promise<unknown>> {
  const read = chainRead(world)
  return {
    call: async (...args: unknown[]) => {
      const tx = args[0] as { to: Address, from?: Address, data: Uint8Array }
      const reply = await read({ to: tx.to, ...(tx.from === undefined ? {} : { from: tx.from }), data: bytesToHex(tx.data) })
      return { value: reply.kind === 'data' ? { data: hexToBytes(reply.data) } : { revert: new Uint8Array() }, proven: reply.proven, block: reply.block ?? 10 }
    },
    getTransactionReceipt: async () => ({ value: null, proven: true })
  }
}

interface Seen { readonly uses: Array<[string, unknown]>, readonly sent: Uint8Array[], readonly signed: unknown[] }

function rig (over: { readonly account?: string, readonly signs?: (tx: { to: string, data: Uint8Array }) => Promise<unknown> } = {}): { readonly context: IntegrationCallContext, readonly deps: SetRecordDeps, readonly seen: Seen } {
  const seen: Seen = { uses: [], sent: [], signed: [] }
  const unsigned = (tx: { to: string, data: Uint8Array }): Uint8Array => hexToBytes(serializeTransaction({ type: 'eip1559', chainId: 1, nonce: 0, gas: 90_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, to: tx.to as Address, data: bytesToHex(tx.data), value: 0n }))
  const handles: Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>> = {
    ETH_0_1: {
      getAddresses: async () => [over.account ?? ME],
      signTransaction: async (...args: unknown[]) => {
        const tx = args[0] as { to: string, data: Uint8Array }
        // The broker refuses the data of a transaction that is not bytes (`bytes` in the code's module), so a fake that took a string would hide the refusal.
        if (!(tx.data instanceof Uint8Array)) throw Object.assign(new Error('signTransaction: transaction.data: not bytes of at most 65536'), { code: 'invalid' })
        seen.signed.push(tx)
        return over.signs === undefined ? unsigned(tx) : await over.signs(tx)
      }
    },
    ETH_NET_0_1: { sendRawTransaction: async (...args: unknown[]) => { seen.sent.push(args[0] as Uint8Array); return {} } }
  }
  const context = {
    deadlineAt: Number.POSITIVE_INFINITY,
    signal: new AbortController().signal,
    use: async (code: string, options?: unknown) => { seen.uses.push([code, options]); return handles[code] ?? null }
  } as unknown as IntegrationCallContext
  let at = 0
  const deps: SetRecordDeps = {
    nodes: async () => nodesOver(),
    refusal: (reason) => new Error(reason),
    unavailable: (words) => Object.assign(new Error(words), { unavailable: true }),
    log: () => {},
    // Every wait takes the time the call may spend, so the settling ends at once with the transaction sent.
    now: () => (at += 70_000),
    wait: async () => {}
  }
  return { context, deps, seen }
}

describe('the ENS record page changing where a name points', () => {
  it('makes a change in a page, which has no Buffer', async () => {
    const { context, deps, seen } = rig()
    vi.stubGlobal('Buffer', undefined)
    try {
      expect(await setRecord(context, deps, NAME, NEW_HASH, NEW_ADDRESS)).toMatchObject({ status: 'sent' })
    } finally {
      vi.unstubAllGlobals()
    }
    expect(seen.sent).toHaveLength(1)
  })

  it('asks the wallet to sign the resolver\'s own call, sends what was signed, and answers sent while the name still reads the old value', async () => {
    const { context, deps, seen } = rig()
    const answer = await setRecord(context, deps, NAME, NEW_HASH, NEW_ADDRESS)
    expect(answer).toMatchObject({ status: 'sent', value: NEW_ADDRESS, transaction: expect.stringMatching(/^0x[0-9a-f]{64}$/) as string })
    const wanted = setContenthashCall(NAME, NEW_HASH, 'node')
    expect(seen.signed).toEqual([{ from: ME, to: LEGACY, data: hexToBytes(wanted.data), chainId: 1 }])
    expect(seen.uses).toContainEqual(['ETH_0_1', { groups: ['addresses', 'sign'] }])
    expect(seen.sent).toHaveLength(1)
  })

  it('asks for the addresses and the signature of the keys code and for the broadcast of the sending one, and for no other group', async () => {
    const { context, deps, seen } = rig()
    await setRecord(context, deps, NAME, NEW_HASH, NEW_ADDRESS)
    expect(seen.uses.map(([code, options]) => [code, (options as { groups?: readonly string[] } | undefined)?.groups])).toEqual([['ETH_0_1', KEYS_GROUPS], ['ETH_0_1', KEYS_GROUPS], ['ETH_NET_0_1', SEND_GROUPS]])
    expect([KEYS_GROUPS, SEND_GROUPS]).toEqual([['addresses', 'sign'], ['broadcast']])
  })

  it('signs and sends nothing for a name the account does not manage', async () => {
    const { context, deps, seen } = rig({ account: OTHER })
    expect(await setRecord(context, deps, NAME, NEW_HASH, NEW_ADDRESS)).toEqual({ status: 'not-manager' })
    expect(seen.signed).toEqual([])
    expect(seen.sent).toEqual([])
  })

  it('answers declined when the person says Not now, and sends nothing', async () => {
    const { context, deps, seen } = rig({ signs: async () => await Promise.reject(Object.assign(new Error('no'), { code: 'denied' })) })
    expect(await setRecord(context, deps, NAME, NEW_HASH, NEW_ADDRESS)).toEqual({ status: 'declined' })
    expect(seen.sent).toEqual([])
  })

  it('refuses to send what the wallet signed when it is not the call that was asked for', async () => {
    const { context, deps, seen } = rig({ signs: async (tx) => hexToBytes(serializeTransaction({ type: 'eip1559', chainId: 1, nonce: 0, gas: 90_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, to: tx.to as Address, data: '0x1234', value: 0n })) })
    await expect(setRecord(context, deps, NAME, NEW_HASH, NEW_ADDRESS)).rejects.toMatchObject({ unavailable: true })
    expect(seen.sent).toEqual([])
  })
})
