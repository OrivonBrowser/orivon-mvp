// What the tests of a signing sheet for a name system's calls share: a wallet whose person installed a name resolver that declares the contract
// `REGISTRY`, a node that answers about it, the providers' say of the contract, and the calldata of the calls the declaration describes.
import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, parseAbi } from 'viem'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { NameCallContract } from '../../../contracts/index.js'
import type { MixProvider } from '../../../trust/score-mix.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ProvenRead, ProvenReadOptions } from '../../standards/routed-proven-read.js'
import { NAMESPACE, REGISTRY, describing, nodeOver, plain, resolverOf } from '../../integrations/tests/name-call-world.js'
import type { Deployed } from '../../integrations/tests/name-call-world.js'
import { ORIGIN, installed, seeded } from '../../integrations/tests/support.js'
import { createNameCalls, nameCallHashOf } from '../name-call-context.js'
import type { NameCallDeps } from '../name-call-context.js'
import { walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

export const FIRST = 'Attila'
export const SECOND = 'Kann'
export const PRINCIPAL = integrationPrincipal(ORIGIN, 'demo') ?? ''
export const HELD_BY = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
export const id = (address: string): string => `caip10:eip155:1:${address}`
export const held = plain()

export const labelOf = (label: string): `0x${string}` => `0x${Buffer.from(label).toString('hex').padEnd(64, '0')}`
export const claimData = (label: string): Uint8Array => hexToBytes(encodeFunctionData({ abi: parseAbi(['function claim(bytes32 name)']), args: [labelOf(label)] } as never).slice(2))
export const setTextData = (label: string, key: string, value: string): Uint8Array =>
  hexToBytes(encodeFunctionData({ abi: parseAbi(['function setText(bytes32 name, string key, string value)']), args: [labelOf(label), key, value] } as never).slice(2))
export const addressWord = (address: string): Uint8Array => hexToBytes(`${'00'.repeat(12)}${address.slice(2)}`)
export const stringAnswer = (text: string): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'string' }], [text]).slice(2))
export const bytesAnswer = (bytes: Uint8Array): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'bytes' }], [`0x${Buffer.from(bytes).toString('hex')}`]).slice(2))

/** What the person's node does: the world's code and slots, and the answer of each view the declaration reads. */
export interface Node {
  readonly chain: NameCallDeps['chain']
  readonly asked: Array<{ readonly fn: string, readonly to: string, readonly data: string, readonly options: ProvenReadOptions }>
}

export interface NodeOptions {
  readonly world?: Readonly<Record<string, Deployed>>
  readonly proven?: boolean
  readonly holder?: string
  readonly text?: string
  /** What a view that returns a contenthash answers: the bytes the record holds. */
  readonly content?: Uint8Array
  readonly deadlineMs?: number
  /** Answers nothing, ever: the node is out of reach. */
  readonly silent?: boolean
  /** Answers every read with a refusal: the person's node has no verified answer to give. */
  readonly refusing?: boolean
}

export function nodeWith (options: NodeOptions = {}): Node {
  const base = nodeOver(options.world ?? { [REGISTRY]: held }, options.proven ?? true)
  const asked: Node['asked'] = []
  const provenRead = async (fn: string, args: readonly unknown[], over: ProvenReadOptions): Promise<ProvenRead> => {
    const transaction = fn === 'call' ? args[0] as { to: string, data: Uint8Array } : undefined
    asked.push({ fn, to: String(transaction?.to ?? args[0]), data: transaction === undefined ? '' : Buffer.from(transaction.data).toString('hex'), options: over })
    if (options.silent === true) return await new Promise<ProvenRead>(() => {})
    if (options.refusing === true) throw new Error('no provider can answer this call now')
    if (transaction === undefined) return await base.read(fn, args, over)
    const selector = Buffer.from(transaction.data.subarray(0, 4)).toString('hex')
    const value = selector === HOLDER_SELECTOR ? addressWord(options.holder ?? `0x${'00'.repeat(20)}`) : options.content !== undefined ? bytesAnswer(options.content) : stringAnswer(options.text ?? '')
    return { value: { data: value, revert: null, offchainLookup: null }, proven: options.proven ?? true, block: 100 }
  }
  return { asked, chain: { provenRead, ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }) } }
}

export const HOLDER_SELECTOR = ((): string => {
  const data = encodeFunctionData({ abi: parseAbi(['function holderOf(bytes32 name)']), args: [labelOf('x')] } as never)
  return data.slice(2, 10)
})()

export interface World {
  readonly fixture: WalletFixture
  readonly node: Node
  readonly hash: string
}

export interface WorldOptions extends NodeOptions {
  readonly entries?: readonly IntegrationEntry[]
  readonly contract?: NameCallContract
  readonly providers?: (hash: string) => readonly MixProvider[]
  readonly answerer?: string | undefined
  readonly revoked?: boolean
  /** The addresses the browser published for the site; left out, the sheet lists none. */
  readonly published?: NameCallDeps['published']
  /** What the answering resolver says of a name's other records; left out, nothing is asked. */
  readonly otherRecords?: NameCallDeps['otherRecords']
  readonly options?: FixtureOptions
}

/** A wallet whose person installed a name resolver that declares the contract `REGISTRY`, with the providers' say of it. */
export async function worldOf (over: WorldOptions = {}): Promise<World> {
  const contract = over.contract ?? describing(held)
  const entries = over.entries ?? seeded(installed(resolverOf([contract]), NAMESPACE))
  const node = nodeWith(over)
  const hash = nameCallHashOf(contract)
  const nameCalls = createNameCalls({ entries: () => entries, revoked: () => over.revoked === true, answerer: () => 'answerer' in over ? over.answerer : PRINCIPAL, chain: node.chain, ...(over.published === undefined ? {} : { published: over.published }), ...(over.otherRecords === undefined ? {} : { otherRecords: over.otherRecords }) })
  const fixture = await walletFixture({ nameCalls, ...over.options })
  fixture.scores.set(id(REGISTRY), 3)
  fixture.voices.set(id(REGISTRY), (over.providers ?? ((each) => [confirming(FIRST, each)]))(hash))
  return { fixture, node, hash }
}

export const confirming = (name: string, hash: string | undefined, first = true): MixProvider => ({ name, first, says: { level: 3 }, ...(hash === undefined ? {} : { nameCalls: [hash] }) })

export const nameCallLines = (fixture: WalletFixture): string[] => fixture.said.filter((line) => line.startsWith('[wallet] name call'))
export const UNKNOWN = /^Contract call \(unknown function 0x[0-9a-f]{8}\)$/
