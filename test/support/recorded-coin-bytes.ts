// Bytes a test of core feeds in, recorded once from the coin library so that no test of core builds them with it. Each function answers only the
// arguments recorded in `recorded-coin-bytes.json`; for a new one, add its key there with any value and run `node test/support/record-coin-bytes.mjs`.
import recorded from './recorded-coin-bytes.json'
import { decode, keyOf } from './recorded-coin-calls.mjs'

function recall<T> (name: keyof typeof recorded, args: unknown[]): T {
  const key = keyOf(args)
  const found = (recorded[name] as Record<string, unknown>)[key]
  if (found === undefined) throw new Error(`no recorded ${name} for ${key}: add it to test/support/recorded-coin-bytes.json and record it`)
  return decode(found) as T
}

export const encodeApprove = (spender: string, amount: bigint): Uint8Array => recall('encodeApprove', [spender, amount])
export const encodeDepositWithExpiry = (vault: string, token: string | null, amount: bigint, memo: string, expiry: bigint): Uint8Array => recall('encodeDepositWithExpiry', [vault, token, amount, memo, expiry])
export const encodeTransfer = (to: string, amount: bigint): Uint8Array => recall('encodeTransfer', [to, amount])
export const encodePermit2 = (token: string, spender: string, amount: bigint, expiration: bigint | number): Uint8Array => recall('encodePermit2Approve', [token, spender, amount, expiration])
export const compressedPublicKey = (privateKey: Uint8Array): Uint8Array => recall('compressedPublicKey', [privateKey])
export const xOnlyPublicKey = (privateKey: Uint8Array): Uint8Array => recall('xOnlyPublicKey', [privateKey])
export const ethPayload = (type: string, body: Uint8Array): Uint8Array => recall('ethPayload', [type, body])
export const encodeAddress = (script: Uint8Array, network: string): string => recall('encodeAddress', [script, network])
export const sendBookChange = (): Uint8Array => recall('sendBookChange', [])
export const sendBookPsbt = (outputs: ReadonlyArray<{ readonly script: Uint8Array, readonly amount: bigint }>): Uint8Array => recall('sendBookPsbt', outputs.flatMap(({ script, amount }) => [script, amount]))
export const digestSignature = (payloadType: string, payload: Uint8Array, key: Uint8Array): Uint8Array => recall('digestSignature', [payloadType, payload, key])
export const nip44Seal = (key: Uint8Array, peer: Uint8Array, payload: Uint8Array): Uint8Array => recall('nip44Seal', [key, peer, payload])
