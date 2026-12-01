// Several Ethereum transactions as one code, for the one device that reads them so: Keystone's `eth-batch-sign-request`. Its firmware takes a
// batch of a swap's shape only (`rust/apps/ethereum/src/batch_tx_rules.rs`, `rule_swap`): one to three transactions of the legacy kind or
// `0x02`, all on one path under its own fingerprint; with two the first is an ERC-20 `approve`, with three the first is an `approve` of
// nothing and the second an `approve`; the last of two or three is the swap and is not read. Any other series, and any other device, is asked
// one request at a time. The device answers an `eth-batch-signature`, one `eth-signature` for each request in the order asked, each with the
// request id it was given. Each is held here to the key and the digest of its own request, as a single answer is, and one that is not fails
// the whole call: nothing is given back for a part. While the one code is on show the person has a second way out beside "My device refused
// this": a device that cannot read it can be shown the same requests one code at a time, which `signBatch` answers as `split` and the caller
// (`operate.many`) takes up in the same call, with no second confirmation.

import { ETHBatchSignRequest, ETHBatchSignature } from '../vendor/ur.js'
import { isKeystoneName } from '../devices.js'
import { shownCode, SPLIT } from './device.js'
import { askDevice } from './device-exchange.js'
import { ETH_SCHEME, readEthPayload } from './eth-payload.js'
import { checkedSignature, ethSignRequest, newRequestId, readSignatureItem } from './eth-request.js'
import { ethKey } from './eth-sign.js'
import { parsePath } from './key-list.js'
import { sameBytes } from './psbt.js'
import { UrError } from './ur-codec.js'

export const BATCH_REQUEST = 'eth-batch-sign-request'
export const BATCH_SIGNATURE = 'eth-batch-signature'
/** The most transactions the firmware reads as one batch. */
export const MAX_BATCH_TRANSACTIONS = 3

const TRANSACTION = 'eth-transaction'
/** The data types of EIP-4527 the firmware batches: a legacy transaction (1) and a typed one (4); messages and typed data it refuses in a batch. */
const BATCHED_TYPES = [1, 4]
/** `approve(address,uint256)`'s selector, then its 32-byte spender and 32-byte amount: the one calldata the firmware reads as an approval, to the byte. */
const APPROVE = Uint8Array.of(0x09, 0x5e, 0xa7, 0xb3)
const APPROVAL_BYTES = 4 + 32 + 32
const AMOUNT_FROM = 4 + 32

const isApproval = (data) => data instanceof Uint8Array && data.length === APPROVAL_BYTES && APPROVE.every((byte, at) => data[at] === byte)
const approvesNothing = (data) => data.subarray(AMOUNT_FROM).every((byte) => byte === 0)

/**
 * The firmware's rule for a batch, over the transactions as `readEthPayload` read them. Null when it takes them as one batch, else a word
 * for the problem report.
 * @param {ReadonlyArray<{ data?: Uint8Array }>} reads
 * @returns {string | null}
 */
export function batchRule (reads) {
  if (reads.length < 1 || reads.length > MAX_BATCH_TRANSACTIONS) return 'count'
  if (reads.length >= 2 && !isApproval(reads[0]?.data)) return 'first-not-approval'
  if (reads.length === 3) {
    if (!approvesNothing(reads[0].data)) return 'first-not-revoke'
    if (!isApproval(reads[1]?.data)) return 'second-not-approval'
  }
  return null
}

const refused = (reason) => ({ ok: false, reason })

/**
 * Whether these requests are one batch for this account's device, and what the code is made of. Several requests are not a batch when
 * the device is not a Keystone, when they are not all transactions under the Ethereum scheme on one path, when the firmware's rule does
 * not take them, or when the code would be more than the device reads: the caller then asks them one at a time. `detail` says which, for a
 * problem report.
 * @param {{ device?: { name?: string }, fingerprint: string, keys: object[] }} account
 * @param {ReadonlyArray<{ scheme: string, path: string, payloadType: string, payload: Uint8Array }>} requests
 * @param {{ fragmentSize?: number, randomBytes?: (bytes: Uint8Array) => Uint8Array }} [options]
 * @returns {{ ok: true, reads: Array<{ digest: Uint8Array }>, ids: Uint8Array[], publicKey: Uint8Array, item: object } | { ok: false, detail: string, worth: boolean }}
 * `worth` is whether the miss is a series a Keystone might have been shown as one, which a report may want to know.
 */
export function planBatch (account, requests, { fragmentSize, randomBytes } = {}) {
  const no = (detail, worth = false) => ({ ok: false, detail, worth })
  if (requests.length < 2) return no('single')
  if (!isKeystoneName(account.device?.name)) return no('device')
  if (!requests.every((request) => request.payloadType === TRANSACTION && request.scheme === ETH_SCHEME)) return no('kind')
  const reads = []
  for (const request of requests) {
    const read = readEthPayload(request.payloadType, request.payload)
    if (!read.ok || !BATCHED_TYPES.includes(read.dataType)) return no('transaction', true)
    reads.push(read)
  }
  const steps = parsePath(requests[0].path)
  const same = (path) => { const other = parsePath(path); return steps !== null && other !== null && steps.length === other.length && steps.every((step, at) => step.index === other[at].index && step.hardened === other[at].hardened) }
  if (steps === null || !requests.every((request) => same(request.path))) return no('path', true)
  const key = ethKey(account, requests[0])
  if (!key.ok) return no('key', true)
  const broken = batchRule(reads)
  if (broken !== null) return no(`rule-${broken}`, true)
  const ids = reads.map(() => newRequestId(randomBytes))
  if (new Set(ids.map((id) => id.join())).size !== ids.length) return no('request-ids', true)
  const item = new ETHBatchSignRequest(reads.map((read, at) => ethSignRequest(account, { path: requests[0].path, publicKey: key.publicKey, read, requestId: ids[at] })))
  try {
    shownCode(item, fragmentSize === undefined ? {} : { fragmentSize })
  } catch (error) {
    return no(error instanceof UrError && error.code === 'too-large' ? 'size' : 'request-code', true)
  }
  return { ok: true, reads, ids, publicKey: key.publicKey, item }
}

/**
 * The signatures of an `eth-batch-signature`, in the order of `ids`, or why not. Each answer is matched to its request by the id the device
 * repeated (so a device that answers in another order is read), and each must be the key's signature of that request's digest.
 * @param {Uint8Array} cbor
 * @param {ReadonlyArray<Uint8Array>} ids the request ids, in the order asked
 * @param {ReadonlyArray<{ digest: Uint8Array }>} reads
 * @param {Uint8Array} publicKey
 * @returns {{ ok: true, signatures: Uint8Array[] } | { ok: false, detail: string }}
 */
export function readBatchSignatures (cbor, ids, reads, publicKey) {
  let answers
  try {
    answers = ETHBatchSignature.fromCBOR(cbor).getSignatures()
  } catch {
    return { ok: false, detail: 'answer-unreadable' }
  }
  if (!Array.isArray(answers) || answers.length !== ids.length) return { ok: false, detail: 'answer-count' }
  const signatures = []
  for (const [at, id] of ids.entries()) {
    const own = answers.filter((answer) => { try { return sameBytes(answer.getRequestId(), id) } catch { return false } })
    if (own.length !== 1) return { ok: false, detail: `answer-request-id-${String(at + 1)}` }
    const read = readSignatureItem(own[0], id)
    const signature = read === null ? null : checkedSignature(read.r, read.s, reads[at].digest, publicKey)
    if (signature === null) return { ok: false, detail: `answer-signature-${String(at + 1)}` }
    signatures.push(signature)
  }
  return { ok: true, signatures }
}

/**
 * The requests as one code through the device: `{ ok: true, signatures }` (one of 65 bytes for each request, in order) or a refusal. The
 * call is all or none: a refused code, an answer that is not complete, or one signature that is not the key's of its own request is
 * `failed` (or `rejected` for the person's no), and nothing is given. The person may ask for the requests one code at a time instead: that
 * is `{ ok: false, reason: 'split' }`, which is no refusal of the call but the caller's cue to ask them so, and it is told to the problem report.
 * @param {{ plan: Extract<ReturnType<typeof planBatch>, { ok: true }>, device: import('./device.js').Device, signal?: AbortSignal, fragmentSize?: number }} job
 * @param {(reason: string, detail: string) => void} [note]
 */
export async function signBatch ({ plan, device, signal, fragmentSize }, note = () => {}) {
  const refuse = (reason, detail) => {
    note(reason, `eth-batch ${detail}`)
    return refused(reason)
  }
  const answered = await askDevice(device, { item: plan.item, accept: [BATCH_SIGNATURE], canSplit: true, ...(signal === undefined ? {} : { signal }), ...(fragmentSize === undefined ? {} : { fragmentSize }) })
  if (!answered.ok && answered.reason === SPLIT) {
    note('one-by-one', 'eth-batch device-did-not-read-it')
    return { ok: false, reason: SPLIT }
  }
  if (!answered.ok) return refuse(answered.reason, answered.detail)
  const read = readBatchSignatures(answered.cbor, plan.ids, plan.reads, plan.publicKey)
  return read.ok ? { ok: true, signatures: read.signatures } : refuse('failed', read.detail)
}

/**
 * What `createOperate` takes to ask a series as one code. `note(reason, detail)` is the problem report's hook: it is told why a refusal
 * happened, and why a series a Keystone might have taken as one was asked one at a time.
 * @param {{ note?: (reason: string, detail: string) => void }} [options]
 */
export function createEthBatcher ({ note = () => {} } = {}) {
  return Object.freeze({
    /** @returns {ReturnType<typeof planBatch>} */
    plan (account, requests, options) {
      const plan = planBatch(account, requests, options)
      if (!plan.ok && plan.worth) note('one-by-one', `eth-batch ${plan.detail}`)
      return plan
    },
    sign: async (job) => await signBatch(job, note)
  })
}
