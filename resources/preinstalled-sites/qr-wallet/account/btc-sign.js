// One Bitcoin request through the device, and the handler that `createOperate` takes for it: refuse what the browser's own signer would
// refuse, show the device the PSBT with its own key origins, check the answer in `btc-answer.js`, and give back the browser's own PSBT with
// the checked signatures. `note(reason, detail)` is told why a request was refused, for the problem report (it carries nothing secret).

import { Buffer, CryptoPSBT } from '../vendor/ur.js'
import { judgeBtcAnswer } from './btc-answer.js'
import { BTC_PSBT, CRYPTO_PSBT, prepareBtcPsbt } from './btc-request.js'
import { askDevice } from './device-exchange.js'

/** The PSBT bytes of a decoded `crypto-psbt`, or null. */
export function psbtOf ({ cbor }) {
  try {
    return new Uint8Array(CryptoPSBT.fromCBOR(Buffer.from(cbor)).getPSBT())
  } catch {
    return null
  }
}

/**
 * One `btc-psbt` request: `{ ok: true, signature }` (the browser's PSBT with the signatures added) or a refusal. `unsupported`,
 * `path-not-served` and `payload-too-large` are said before the device is asked; `rejected` is the person's no; every answer the device
 * gives that is not a valid signature of this request is `failed`.
 * @param {{ account: object, request: object, device: import('./device.js').Device, signal?: AbortSignal, fragmentSize?: number, position?: { index: number, count: number } }} job
 * @param {(reason: string, detail: string) => void} [note]
 */
export async function signBitcoin ({ account, request, device, signal, fragmentSize, position }, note = () => {}) {
  const refuse = (reason, detail) => {
    note(reason, detail)
    return { ok: false, reason }
  }
  const prepared = prepareBtcPsbt(account, request)
  if (!prepared.ok) return refuse(prepared.reason, prepared.detail)
  const answered = await askDevice(device, { item: prepared.item, accept: [CRYPTO_PSBT], ...(signal === undefined ? {} : { signal }), ...(fragmentSize === undefined ? {} : { fragmentSize }), ...(position === undefined ? {} : { position }) })
  if (!answered.ok) return refuse(answered.reason, answered.detail)
  const psbt = psbtOf(answered)
  if (psbt === null) return refuse('failed', 'answer-unreadable')
  const judged = judgeBtcAnswer(prepared, psbt)
  return judged.ok ? { ok: true, signature: judged.psbt } : refuse('failed', judged.detail)
}

/**
 * What `createOperate` takes for the Bitcoin payload types.
 * @param {{ note?: (reason: string, detail: string) => void }} [options]
 */
export function createBitcoinHandler ({ note } = {}) {
  return Object.freeze({
    handles: (request) => request?.payloadType === BTC_PSBT,
    sign: async (job) => await signBitcoin(job, note),
    /** The refusal this request would meet before the device is asked, or null: a series is refused whole before its first code is shown. */
    preflight: (job) => {
      const prepared = prepareBtcPsbt(job.account, job.request)
      if (prepared.ok) return null
      note(prepared.reason, prepared.detail)
      return { ok: false, reason: prepared.reason }
    }
  })
}

/** The handler with no problem-report hook, which `createOperate` uses unless it is given another. */
export const bitcoinHandler = createBitcoinHandler()
