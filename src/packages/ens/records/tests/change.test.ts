import { bytesToHex, hexToBytes, serializeTransaction } from 'viem'
import type { Address, Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import type { OrivonUse } from '../../../../contracts/index.js'
import { LEGACY, ME, MIRROR, chainRead, ethEntries, labelOf } from '../../integration/tests/ens-chain-model.test-helpers.js'
import type { World } from '../../integration/tests/ens-chain-model.test-helpers.js'
import { NOT_AN_ADDRESS, NO_NODE, changeRecord, unproven, wordsOf } from '../change.js'
import { setContenthashCall } from '../manager.js'

// What the record page does for a person who presses Change: the page's `orivon.use` is a site's, which hands back plain values, never a word on proof.

const NAME = 'garden.eth'
const ADDRESS = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OLD_HASH: Hex = '0xe3010170122000000000000000000000000000000000000000000000000000000000000000'

const world: World = {
  v1: { [NAME]: { owner: ME, resolver: LEGACY } },
  registries: ethEntries({ [labelOf(NAME)]: { resolver: MIRROR } }),
  resolvers: { [MIRROR]: { kind: 'mirror' }, [LEGACY]: { kind: 'legacy', hashes: { [NAME]: OLD_HASH } } }
}

type Handle = Record<string, (...args: unknown[]) => Promise<unknown>>

/** The Ethereum read code as a site gets it: the plain value of each call, over the model of the chain. */
function plainNodes (): Handle {
  const read = chainRead(world)
  return {
    call: async (...args: unknown[]) => {
      const tx = args[0] as { to: Address, from?: Address, data: Uint8Array }
      const reply = await read({ to: tx.to, ...(tx.from === undefined ? {} : { from: tx.from }), data: bytesToHex(tx.data) })
      return reply.kind === 'data' ? { data: hexToBytes(reply.data) } : { revert: new Uint8Array() }
    },
    getTransactionReceipt: async () => null
  }
}

interface Rig {
  readonly use: OrivonUse
  readonly asked: string[]
  readonly signed: Array<{ from: string, to: string, data: Uint8Array }>
  readonly sent: Uint8Array[]
}

function rig (over: { readonly nodes?: Handle | null, readonly refuses?: boolean } = {}): Rig {
  const asked: string[] = []
  const signed: Array<{ from: string, to: string, data: Uint8Array }> = []
  const sent: Uint8Array[] = []
  const handles: Record<string, Handle | null> = {
    ETH_NET_0_1_READONLY: over.nodes === undefined ? plainNodes() : over.nodes,
    ETH_0_1: {
      getAddresses: async () => [ME],
      signTransaction: async (...args: unknown[]) => {
        const tx = args[0] as { from: string, to: string, data: Uint8Array }
        // The broker refuses the data of a transaction that is not bytes (`bytes` in the code's module), so a fake that took a string would hide the refusal.
        if (!(tx.data instanceof Uint8Array)) throw Object.assign(new Error('signTransaction: transaction.data: not bytes of at most 65536'), { code: 'invalid' })
        signed.push(tx)
        if (over.refuses === true) throw Object.assign(new Error('denied'), { code: 'denied' })
        return hexToBytes(serializeTransaction({ type: 'eip1559', chainId: 1, nonce: 0, gas: 90_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, to: tx.to as Address, data: bytesToHex(tx.data) }))
      }
    },
    ETH_NET_0_1: { sendRawTransaction: async (...args: unknown[]) => { sent.push(args[0] as Uint8Array); return {} } }
  }
  const use = (async (code: string) => { asked.push(code); return handles[code] ?? null }) as unknown as OrivonUse
  return { use, asked, signed, sent }
}

/** A clock that moves past the end of the wait for the change to be seen at each look, so the answer is the one sent. */
const jumping = (): (() => number) => { let at = 0; return () => (at += 70_000) }

describe('the record page', () => {
  it('says that an address which is not a contenthash is not one, and asks for nothing', async () => {
    const { use, asked } = rig()
    expect(await changeRecord(use, new AbortController().signal, NAME, 'https://example.com', jumping())).toBe(NOT_AN_ADDRESS)
    expect(asked).toEqual([])
  })

  it('reads the name with the nodes of a site, signs the resolver\'s own call for the person\'s account and sends what was signed', async () => {
    const { use, signed, sent } = rig()
    const words = await changeRecord(use, new AbortController().signal, ` ${NAME} `, ` ${ADDRESS} `, jumping())
    expect(words).toMatch(/^The change of garden\.eth was sent \(0x[0-9a-f]{64}\) and is not on the chain yet\.$/)
    const encoded = signed[0]
    expect(signed).toHaveLength(1)
    expect(encoded).toMatchObject({ from: ME, to: LEGACY })
    expect(bytesToHex(encoded?.data ?? new Uint8Array()).startsWith(setContenthashCall(NAME, '0xe501017200', 'node').data.slice(0, 10))).toBe(true)
    expect(sent).toHaveLength(1)
  })

  it('stops at Not now with nothing sent', async () => {
    const { use, sent } = rig({ refuses: true })
    expect(await changeRecord(use, new AbortController().signal, NAME, ADDRESS, jumping())).toBe('You did not confirm the change: nothing was signed or sent.')
    expect(sent).toEqual([])
  })

  it('says so when no Ethereum node is set, with nothing signed and nothing sent', async () => {
    const { use, signed, sent } = rig({ nodes: null })
    expect(await changeRecord(use, new AbortController().signal, NAME, ADDRESS, jumping())).toBe(NO_NODE)
    expect([signed, sent]).toEqual([[], []])
  })

  it('takes every answer of a site\'s handle as not proven', async () => {
    const handle = unproven({ call: async () => ({ data: new Uint8Array() }), none: undefined })
    expect(Object.keys(handle)).toEqual(['call'])
    expect(await handle['call']?.()).toEqual({ value: { data: new Uint8Array() }, proven: false })
  })

  it('tells each end of a change in words that name the name', () => {
    expect(wordsOf({ status: 'seen', value: ADDRESS, proven: true }, NAME)).toBe(`${NAME} now points to ${ADDRESS}, checked on this computer.`)
    expect(wordsOf({ status: 'seen', value: ADDRESS, proven: false }, NAME)).toBe(`${NAME} now points to ${ADDRESS}, as your Ethereum nodes say.`)
    expect(wordsOf({ status: 'not-manager' }, NAME)).toBe(`Your account does not control ${NAME}: nothing was signed or sent.`)
    expect(wordsOf({ status: 'no-resolver' }, NAME)).toBe(`${NAME} has no resolver to change: nothing was signed or sent.`)
    expect(wordsOf({ status: 'failed' }, NAME)).toBe(`The change of ${NAME} was sent and failed on the chain.`)
  })
})
