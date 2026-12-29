// What an Ethereum Account answers to a payload of the wallet, computed with viem for a test of core, which does not use the coin library.
// A payload is one byte naming its kind and then its body: 1 an unsigned transaction, 2 a personal message.
import { bytesToHex, hashMessage, hexToBytes, keccak256 } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

/** The 32 bytes an Account signs for a payload. Throws for a kind no test here signs, so none signs the wrong bytes. */
export function ethDigest (type: string, payload: Uint8Array): Uint8Array {
  const body = payload.subarray(1)
  if (type === 'eth-transaction' && payload[0] === 1) return keccak256(body, 'bytes')
  if (type === 'eth-personal-message' && payload[0] === 2) return hashMessage({ raw: body }, 'bytes')
  throw new Error(`no digest here for a ${type} payload`)
}

/** The signature under `privateKey`, as an Account writes it: r, s, then the recovery id, 0 or 1. */
export async function signEthPayload (type: string, payload: Uint8Array, privateKey: `0x${string}`): Promise<Uint8Array> {
  const signature = hexToBytes(await privateKeyToAccount(privateKey).sign({ hash: bytesToHex(ethDigest(type, payload)) }))
  signature[64] = (signature[64] as number) - 27
  return signature
}
