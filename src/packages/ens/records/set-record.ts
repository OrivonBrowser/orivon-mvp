// The change of where a `.eth` name points, as the record page makes it: it reads who controls the name and whether the person's account may change it (`manager.ts`), builds the
// resolver's `setContenthash` in the form that resolver takes, asks the person's wallet to sign it as an ordinary call of a contract the resolver's declaration lists (`../integration/declaration.ts`
// `contracts`, which is how the sheet words it), sends what was signed through the person's nodes, and reads the name again once the nodes report the transaction as mined. A read through a site's `use` (the record page's) carries no proof and no block, so it is not ordered after the block that holds the transaction; one through an integration's own `use` is. It says, with
// the call it asks the wallet to sign, what the name's other records are (`UseOptions.otherRecords`): an integration's own `use` honours it, a site's ignores it, and the sheet then draws the
// cautious words as the browser's own. It holds no key and no node.
import { hexToBytes, keccak256, parseTransaction } from 'viem'
import type { Hex } from 'viem'
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { contenthashAddress } from '../../../protocols/ens/contenthash-encode.js'
import { ensNameFromHost } from '../integration/name.js'
import { readContenthash, readManagement } from './manager.js'
import { chainReadOf } from './use-chain-read.js'
import type { Handle } from '../integration/use-nodes.js'

const MAINNET = 1
/** The groups of `ETH_0_1` the page asks for: the person's addresses and the one signature of a change. The series, the plan and the batch of the code are never asked. */
export const KEYS_GROUPS: readonly string[] = ['addresses', 'sign']
/** The group of `ETH_NET_0_1` the page asks for: sending the signed change. Reading the chain is the other code's, asked without proof of its own. */
export const SEND_GROUPS: readonly string[] = ['broadcast']
/** How often it asks for the receipt, and how long before the call's end it stops, so the answer still arrives. */
const POLL_MS = 3_000
const FINISH_MARGIN_MS = 4_000
/** The longest it waits for the transaction to be seen after sending it: a call may have no deadline to count to, and the person is told the hash to read it by. */
const SETTLE_MS = 60_000

export interface SetRecordAnswer {
  readonly status: 'sent' | 'seen' | 'declined' | 'not-manager' | 'no-resolver' | 'failed'
  readonly transaction?: string
  readonly value?: string
  readonly previous?: string | null
  readonly block?: number
  readonly proven?: boolean
}

export interface SetRecordDeps {
  /** The standard Ethereum read code asked with proof: the nodes the judgement and the receipt are read through. */
  readonly nodes: () => Promise<Handle>
  readonly refusal: (reason: string) => Error
  readonly unavailable: (words: string) => Error
  readonly log: (line: string) => void
  readonly now?: () => number
  /** Resolves after `ms`, or as soon as `signal` aborts. */
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>
}

type Use = (code: string, options?: { readonly groups?: readonly string[], readonly otherRecords?: 'inherited' | 'set' | 'unknown' }) => Promise<Record<string, ((...args: unknown[]) => Promise<unknown>) | undefined> | null>

const codeOf = (error: unknown): string | undefined => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : undefined
}

const wait = async (ms: number, signal: AbortSignal): Promise<void> => await new Promise<void>((resolve) => {
  const timer = setTimeout(done, ms)
  function done (): void { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
  signal.addEventListener('abort', done, { once: true })
})

/** One function of a code the person granted this integration, or the failure that says it is not available. */
async function functionOf (context: Pick<IntegrationCallContext, 'use'>, deps: SetRecordDeps, code: string, name: string, options?: Parameters<Use>[1]): Promise<(...args: unknown[]) => Promise<unknown>> {
  const handle = await (context.use as unknown as Use)(code, options)
  const fn = handle?.[name]
  if (fn === undefined) throw deps.unavailable('no account or node is set to change a name')
  return fn
}

export async function setRecord (context: Pick<IntegrationCallContext, 'use' | 'signal' | 'deadlineAt'>, deps: SetRecordDeps, rawName: string, hash: Hex, valueAddress: string): Promise<SetRecordAnswer> {
  const name = ensNameFromHost(rawName)
  const now = deps.now ?? Date.now
  const sleep = deps.wait ?? wait
  const getAddresses = await functionOf(context, deps, 'ETH_0_1', 'getAddresses', { groups: KEYS_GROUPS })
  const addresses = await getAddresses()
  const account = Array.isArray(addresses) ? addresses[0] : undefined
  if (typeof account !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(account)) throw deps.unavailable('no account is set to change a name')
  const nodes = await deps.nodes()
  const read = chainReadOf(nodes)
  const managed = await readManagement(read, name, account as `0x${string}`, hash)
  if (managed.kind === 'no-resolver' || managed.kind === 'not-manager') return { status: managed.kind }
  if (managed.kind === 'unjudged') throw deps.unavailable(managed.words)
  // What this resolver knows of the name's other records, said with the call: the wallet draws it as this resolver's own word.
  const signTransaction = await functionOf(context, deps, 'ETH_0_1', 'signTransaction', { groups: KEYS_GROUPS, otherRecords: managed.otherRecords ?? 'set' })
  let signed: unknown
  try {
    // `ETH_0_1.signTransaction` takes the call's data as bytes, as every function of the code does: the broker refuses a hexadecimal string there.
    signed = await signTransaction({ from: account, to: managed.resolver, data: hexToBytes(managed.data), chainId: MAINNET })
  } catch (error) {
    if (codeOf(error) === 'denied') return { status: 'declined' }
    throw error
  }
  const sentBytes = signed instanceof Uint8Array ? signed : undefined
  const sent = sentBytes === undefined ? null : (() => { try { return parseTransaction(`0x${Buffer.from(sentBytes).toString('hex')}`) } catch { return null } })()
  if (sentBytes === undefined || sent === null || sent.chainId !== MAINNET || sent.to?.toLowerCase() !== managed.resolver.toLowerCase() || (sent.value ?? 0n) !== 0n || sent.data?.toLowerCase() !== managed.data.toLowerCase()) throw deps.unavailable('the wallet signed something else than was asked')
  const send = await functionOf(context, deps, 'ETH_NET_0_1', 'sendRawTransaction', { groups: SEND_GROUPS })
  let reached = true
  try {
    await send(sentBytes)
  } catch (error) {
    // A send that timed out or was closed may have reached the network: the transaction is named, and the caller reads it by its hash.
    reached = codeOf(error) === 'timeout' || codeOf(error) === 'closed'
    if (!reached) throw deps.unavailable('the transaction could not be sent')
  }
  deps.log(`ens: a change of a record was sent${reached ? '' : ' (not known to have arrived)'}`)
  const txid = keccak256(`0x${Buffer.from(sentBytes).toString('hex')}`)
  const previous = contenthashAddress(Uint8Array.from(Buffer.from(managed.previous.slice(2), 'hex')))
  const sentAs = { transaction: txid, value: valueAddress, previous }
  const getReceipt = nodes['getTransactionReceipt']
  const stopAt = Math.min(context.deadlineAt - FINISH_MARGIN_MS, now() + SETTLE_MS)
  for (;;) {
    const left = stopAt - now()
    if (left <= 0 || context.signal.aborted) return { status: 'sent', ...sentAs }
    await sleep(Math.min(POLL_MS, left), context.signal)
    if (context.signal.aborted || now() >= stopAt || getReceipt === undefined) return { status: 'sent', ...sentAs }
    const receipt = await getReceipt(txid).catch(() => null) as { value?: unknown, proven?: unknown } | null
    const found = receipt?.value as { status?: unknown, blockNumber?: unknown } | null | undefined
    if (found === null || found === undefined) continue
    if (found.status === 0) return { status: 'failed', ...sentAs }
    if (found.status !== 1 || typeof found.blockNumber !== 'number') continue
    const current = await readContenthash(read, name).catch(() => null)
    if (current === null || current.hash === null || current.hash.toLowerCase() !== hash.toLowerCase()) continue
    // A read from before the block that holds the transaction says nothing of it.
    if (current.block !== undefined && current.block < found.blockNumber) continue
    return { status: 'seen', ...sentAs, block: current.block ?? found.blockNumber, proven: receipt?.proven === true && current.proven }
  }
}
