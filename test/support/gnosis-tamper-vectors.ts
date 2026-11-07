// The lies a Gnosis server can tell, each one a change of a single field of one recorded answer (`gnosis-replay-support.ts`), the read that exposes it and the words in
// which the light client refuses it. A vector changes nothing outside its answer, says which request the changed answer is served for, and `tamper` fails when the answer
// it was told to change is not in the recording or comes out unchanged, so a vector can never pass because it altered nothing or was never asked.
import type { RecordedAnswers, RecordedReads } from './gnosis-replay-support.js'

/** A parsed answer, which a vector changes in place. */
type Loose = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

/** The reads of the module that the recording holds an answer for: the name of the function a page calls, and what the host is asked to answer it. */
export type ReadName = 'chainId' | 'blockNumber' | 'getBalance' | 'getTransactionCount' | 'getCode' | 'callDecimals' | 'callBalanceOf' | 'getLogs' | 'getLogsSplit' | 'getTransactionReceipt'

export interface ReadRequest {
  /** The function of `GNOSIS_NET_0_1` a page calls. */
  readonly fn: string
  readonly args: readonly unknown[]
  /** The JSON-RPC method the host is asked, and its parameters. */
  readonly method: string
  readonly params: readonly unknown[]
}

const BALANCE_OF = '0x70a08231'
const DECIMALS = '0x313ce567'

/** What each read asks, from the recording's own facts. A page's `call` takes the bytes as `{ $hex }`; the host takes them as hex. */
export function readRequest (name: ReadName, reads: RecordedReads): ReadRequest {
  const balanceOf = `${BALANCE_OF}${'0'.repeat(24)}${reads.holder.slice(2)}`
  switch (name) {
    case 'chainId': return { fn: 'chainId', args: [], method: 'eth_chainId', params: [] }
    case 'blockNumber': return { fn: 'blockNumber', args: [], method: 'eth_blockNumber', params: [] }
    case 'getBalance': return { fn: 'getBalance', args: [reads.address], method: 'eth_getBalance', params: [reads.address, 'latest'] }
    case 'getTransactionCount': return { fn: 'getTransactionCount', args: [reads.address], method: 'eth_getTransactionCount', params: [reads.address, 'latest'] }
    case 'getCode': return { fn: 'getCode', args: [reads.address], method: 'eth_getCode', params: [reads.address, 'latest'] }
    case 'callDecimals': return { fn: 'call', args: [{ to: reads.address, data: { $hex: DECIMALS.slice(2) } }], method: 'eth_call', params: [{ to: reads.address, data: DECIMALS }, 'latest'] }
    case 'callBalanceOf': return { fn: 'call', args: [{ to: reads.address, data: { $hex: balanceOf.slice(2) } }], method: 'eth_call', params: [{ to: reads.address, data: balanceOf }, 'latest'] }
    case 'getLogs': return { fn: 'getLogs', args: [reads.logFilter], method: 'eth_getLogs', params: [reads.logFilter] }
    case 'getLogsSplit': return { fn: 'getLogs', args: [reads.splitLogFilter], method: 'eth_getLogs', params: [reads.splitLogFilter] }
    case 'getTransactionReceipt': return { fn: 'getTransactionReceipt', args: [reads.transactionHash], method: 'eth_getTransactionReceipt', params: [reads.transactionHash] }
  }
}

/** The recording's answers a vector looks for, found by what they are about. */
interface Facts {
  readonly answers: Loose
  /** The one execution answer whose key starts with `prefix`; throws when none or several do. */
  readonly execution: (prefix: string) => { readonly key: string, readonly entry: Loose }
  readonly beacon: (prefix: string) => { readonly path: string, readonly data: Loose }
  /** The block that holds the recorded transaction: its hash and number. */
  readonly transactionBlock: { readonly hash: string, readonly number: string }
  /** The newest block the recording proved: the hash the client is started on. */
  readonly head: { readonly hash: string }
}

function factsOf (answers: Loose): Facts {
  const execution = (prefix: string): { key: string, entry: Loose } => {
    const keys = Object.keys(answers['execution']).filter((key) => key.startsWith(prefix))
    if (keys.length !== 1) throw new Error(`${String(keys.length)} recorded answers start with ${prefix}`)
    return { key: keys[0]!, entry: answers['execution'][keys[0]!] as Loose }
  }
  const beacon = (prefix: string): { path: string, data: Loose } => {
    const paths = Object.keys(answers['consensus']).filter((path) => path.startsWith(prefix))
    if (paths.length !== 1) throw new Error(`${String(paths.length)} recorded beacon answers start with ${prefix}`)
    return { path: paths[0]!, data: (answers['consensus'][paths[0]!] as Loose)['body'] as Loose }
  }
  const receipt = execution('eth_getTransactionReceipt').entry['result'] as Loose
  const headNumber = (answers['reads'] as Loose)['expected'].blockNumber as string
  const headKey = Object.keys(answers['execution']).find((key) => key.startsWith('eth_getBlockByHash [') && (answers['execution'][key] as Loose)['result']?.number === headNumber)
  if (headKey === undefined) throw new Error(`no recorded block ${headNumber}`)
  return { answers, execution, beacon, transactionBlock: { hash: receipt['blockHash'] as string, number: receipt['blockNumber'] as string }, head: { hash: (answers['execution'][headKey] as Loose)['result'].hash as string } }
}

/** The same hex with its last digit changed. */
export function flip (hex: string): string {
  const at = Math.max(2, hex.length - 3)
  return `${hex.slice(0, at)}${hex[at] === '0' ? '1' : '0'}${hex.slice(at + 1)}`
}

export interface TamperVector {
  readonly id: string
  /** What the server lies about, for a test's name. */
  readonly lie: string
  /** The read that exposes the lie, or `start`: a lie about the chain's consensus, which the client refuses by never syncing. */
  readonly read: ReadName | 'start'
  /** Changes the answer in place and returns the start of the request key it is served for (`POST <method> <params>` or `GET <path>`). */
  readonly change: (facts: Facts) => string
  /** The words of the client's refusal, as the host reports them. */
  readonly refusal: RegExp
  /** How the host classifies the refusal. */
  readonly failure: 'unverifiable' | 'unavailable'
}

const ACCOUNT_PROOF = (address: string): string => `eth_getProof ["${address}",[],`
const UNVERIFIABLE = 'unverifiable'
const UNAVAILABLE = 'unavailable'

export const TAMPER_VECTORS: readonly TamperVector[] = [
  {
    id: 'balance', lie: 'a balance in an account proof', read: 'getBalance', failure: UNVERIFIABLE, refusal: /invalid account proof for address/,
    change: ({ answers, execution }) => { const { key, entry } = execution(ACCOUNT_PROOF(answers['reads'].address)); entry['result'].balance = flip(entry['result'].balance); return `POST ${key}` }
  },
  {
    id: 'nonce', lie: 'a transaction count in an account proof', read: 'getTransactionCount', failure: UNVERIFIABLE, refusal: /invalid account proof for address/,
    change: ({ answers, execution }) => { const { key, entry } = execution(ACCOUNT_PROOF(answers['reads'].address)); entry['result'].nonce = flip(entry['result'].nonce); return `POST ${key}` }
  },
  {
    id: 'code', lie: 'the code of a contract', read: 'getCode', failure: UNAVAILABLE, refusal: /code hash mismatch for address/,
    change: ({ answers, execution }) => { const { key, entry } = execution(`eth_getCode ["${answers['reads'].address}"`); entry['result'] = flip(entry['result']); return `POST ${key}` }
  },
  {
    id: 'storage-node', lie: 'a node of a storage proof, under a call that reads storage', read: 'callBalanceOf', failure: UNVERIFIABLE, refusal: /invalid storage proof for address/,
    change: ({ answers, execution }) => {
      const holderSlot = Object.keys(answers['execution']).find((key) => key.startsWith(`eth_getProof ["${answers['reads'].address}",["0x`) && !key.includes('0000000000000000000000000000000000000000000000000000000000000002"]'))
      if (holderSlot === undefined) throw new Error('no storage proof of the holder in the recording')
      const { entry } = execution(holderSlot)
      const proof = entry['result'].storageProof[0].proof as string[]
      proof[proof.length - 1] = flip(proof[proof.length - 1]!)
      return `POST ${holderSlot}`
    }
  },
  {
    id: 'storage-value', lie: 'the value a storage proof is for', read: 'callBalanceOf', failure: UNVERIFIABLE, refusal: /invalid storage proof for address/,
    change: ({ answers, execution }) => {
      const holderSlot = Object.keys(answers['execution']).find((key) => key.startsWith(`eth_getProof ["${answers['reads'].address}",["0x`) && !key.includes('0000000000000000000000000000000000000000000000000000000000000002"]'))
      if (holderSlot === undefined) throw new Error('no storage proof of the holder in the recording')
      const { entry } = execution(holderSlot)
      entry['result'].storageProof[0].value = flip(entry['result'].storageProof[0].value)
      return `POST ${holderSlot}`
    }
  },
  {
    id: 'log', lie: 'the data of a log', read: 'getLogs', failure: UNAVAILABLE, refusal: /missing log for transaction/,
    change: ({ answers, execution }) => { const { key, entry } = execution(`eth_getLogs [{"fromBlock":"${answers['reads'].logFilter.fromBlock}","toBlock":"${answers['reads'].logFilter.toBlock}"`); entry['result'][0].data = flip(entry['result'][0].data); return `POST ${key}` }
  },
  {
    id: 'split-first-piece', lie: 'the data of a log in the first piece of a log query that is checked in pieces', read: 'getLogsSplit', failure: UNAVAILABLE, refusal: /missing log for transaction/,
    change: ({ answers, execution }) => { const { key, entry } = execution(answers['reads'].splitPieces[0]); entry['result'][0].data = flip(entry['result'][0].data); return `POST ${key}` }
  },
  {
    id: 'split-last-piece', lie: 'the data of a log in the last piece of a log query that is checked in pieces', read: 'getLogsSplit', failure: UNAVAILABLE, refusal: /missing log for transaction/,
    change: ({ answers, execution }) => { const { key, entry } = execution(answers['reads'].splitPieces.at(-1)); entry['result'][0].data = flip(entry['result'][0].data); return `POST ${key}` }
  },
  {
    id: 'split-added-log', lie: 'a log the receipts do not hold, added to the last piece of a log query that is checked in pieces', read: 'getLogsSplit', failure: UNAVAILABLE, refusal: /missing log for transaction/,
    change: ({ answers, execution }) => {
      const { key, entry } = execution(answers['reads'].splitPieces.at(-1))
      const logs = entry['result'] as Loose[]
      logs.push({ ...logs[0], data: flip(logs[0]!['data']), logIndex: flip(logs[0]!['logIndex']) })
      return `POST ${key}`
    }
  },
  {
    id: 'receipt-block-field', lie: 'a field of a receipt in the receipts of a block, under a log query', read: 'getLogs', failure: UNAVAILABLE, refusal: /receipts root mismatch for block/,
    change: ({ answers, execution, transactionBlock }) => {
      const { key, entry } = execution(`eth_getBlockReceipts [{"blockHash":"${transactionBlock.hash}"`)
      const receipt = (entry['result'] as Loose[]).find((one) => one['transactionHash'] === answers['reads'].transactionHash) as Loose
      receipt['cumulativeGasUsed'] = flip(receipt['cumulativeGasUsed'])
      return `POST ${key}`
    }
  },
  {
    id: 'receipt-field', lie: 'a field of the receipt of a transaction', read: 'getTransactionReceipt', failure: UNAVAILABLE, refusal: /receipts root mismatch for block/,
    change: ({ answers, execution, transactionBlock }) => {
      const { key, entry } = execution(`eth_getBlockReceipts [{"blockHash":"${transactionBlock.hash}"`)
      const receipt = (entry['result'] as Loose[]).find((one) => one['transactionHash'] === answers['reads'].transactionHash) as Loose
      receipt['status'] = receipt['status'] === '0x1' ? '0x0' : '0x1'
      return `POST ${key}`
    }
  },
  {
    id: 'block-hash-named', lie: 'the hash of the block that holds a transaction, a block the server then gives under a name that is not its own', read: 'getTransactionReceipt', failure: UNAVAILABLE, refusal: /historical block does not match requested block/,
    change: ({ answers, execution, transactionBlock }) => {
      const lied = flip(transactionBlock.hash)
      const { key: blockKey, entry: block } = execution(`eth_getBlockByHash ["${transactionBlock.hash}"`)
      answers['execution'][blockKey.replace(transactionBlock.hash, lied)] = block
      execution('eth_getTransactionReceipt').entry['result'].blockHash = lied
      return `POST ${blockKey.replace(transactionBlock.hash, lied)}`
    }
  },
  {
    id: 'block-header', lie: 'a field of the header of an older block, which no longer hashes to the hash it is given', read: 'getLogs', failure: UNVERIFIABLE, refusal: /block validation failed: hash mismatch or invalid block structure/,
    change: ({ execution, transactionBlock }) => { const { key, entry } = execution(`eth_getBlockByNumber ["${transactionBlock.number}"`); entry['result'].gasUsed = flip(entry['result'].gasUsed); return `POST ${key}` }
  },
  {
    id: 'block-hash-history', lie: 'the hash the history contract holds for an older block', read: 'getLogs', failure: UNVERIFIABLE, refusal: /invalid storage proof for address: 0x0000F90827F1C53a10cb7A02335B175320002935/,
    change: ({ answers, execution }) => { const oldest = Math.min(...(answers['reads'].expected.getLogs as Loose[]).map((log) => Number(BigInt(log['blockNumber'])))); const { key, entry } = execution(`eth_getProof ["0x0000f90827f1c53a10cb7a02335b175320002935",["0x${(BigInt(oldest) % 8191n).toString(16).padStart(64, '0')}"]`); entry['result'].storageProof[0].value = flip(entry['result'].storageProof[0].value); return `POST ${key}` }
  },
  {
    id: 'head-header', lie: 'a field of the header of the newest block, which no longer hashes to the hash the sync committee signed', read: 'start', failure: UNAVAILABLE, refusal: /failed local hash validation/,
    change: ({ execution, head }) => { const { key, entry } = execution(`eth_getBlockByHash ["${head.hash}"`); entry['result'].stateRoot = flip(entry['result'].stateRoot); return `POST ${key}` }
  },
  {
    id: 'finality-signature', lie: 'the signature of a finality update', read: 'start', failure: UNAVAILABLE, refusal: /invalid sync committee signature/,
    change: ({ beacon }) => { const { path, data } = beacon('/eth/v1/beacon/light_client/finality_update'); const aggregate = data['data'].sync_aggregate; aggregate.sync_committee_signature = flip(aggregate.sync_committee_signature); return `GET ${path}` }
  },
  {
    id: 'finality-participation', lie: 'the participation of a finality update, which a committee too small to count has signed', read: 'start', failure: UNAVAILABLE, refusal: /insufficient participation/,
    change: ({ beacon }) => { const { path, data } = beacon('/eth/v1/beacon/light_client/finality_update'); data['data'].sync_aggregate.sync_committee_bits = `0x${'00'.repeat(64)}`; return `GET ${path}` }
  },
  {
    id: 'finality-proof', lie: 'the state root a finality update names', read: 'start', failure: UNAVAILABLE, refusal: /invalid finality proof/,
    change: ({ beacon }) => { const { path, data } = beacon('/eth/v1/beacon/light_client/finality_update'); const header = data['data'].finalized_header.beacon; header.state_root = flip(header.state_root); return `GET ${path}` }
  },
  {
    id: 'execution-payload', lie: 'the execution block a finality update names', read: 'start', failure: UNAVAILABLE, refusal: /invalid execution payload proof/,
    change: ({ beacon }) => { const { path, data } = beacon('/eth/v1/beacon/light_client/finality_update'); const execution = data['data'].attested_header.execution; execution.block_number = String(Number(execution.block_number) + 1); return `GET ${path}` }
  },
  {
    id: 'bootstrap-committee', lie: 'a key of the sync committee the bootstrap names', read: 'start', failure: UNAVAILABLE, refusal: /invalid current sync committee proof/,
    change: ({ beacon }) => { const { path, data } = beacon('/eth/v1/beacon/light_client/bootstrap/'); const keys = data['data'].current_sync_committee.pubkeys as string[]; keys[3] = flip(keys[3]!); return `GET ${path}` }
  },
  {
    id: 'next-committee', lie: 'a key of the next sync committee an update names', read: 'start', failure: UNAVAILABLE, refusal: /invalid next sync committee proof/,
    change: ({ beacon }) => { const { path, data } = beacon('/eth/v1/beacon/light_client/updates?'); const keys = (data as unknown as Loose[])[0]!['data'].next_sync_committee.pubkeys as string[]; keys[5] = flip(keys[5]!); return `GET ${path}` }
  }
]

/** The recording with the vector's lie in it, and the key of the request the changed answer is served for. Throws when the vector changed nothing. */
export function tamper (answers: RecordedAnswers, vector: TamperVector): { readonly answers: RecordedAnswers, readonly served: string } {
  const draft = structuredClone(answers) as unknown as Loose
  const served = vector.change(factsOf(draft))
  if (JSON.stringify(draft) === JSON.stringify(answers)) throw new Error(`the vector for ${vector.lie} changed nothing`)
  const key = served.slice(served.indexOf(' ') + 1)
  const table = served.startsWith('GET ') ? draft['consensus'] : draft['execution']
  if (table[key] === undefined) throw new Error(`the vector for ${vector.lie} names ${served}, which the recording does not hold`)
  return { answers: draft as unknown as RecordedAnswers, served }
}
