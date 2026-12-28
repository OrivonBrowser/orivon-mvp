// The KZG commitment of a blob over Ethereum's mainnet trusted setup, by micro-eth-signer's KZG and the setup package its author keeps. This is
// the one file that imports them: the page loads it in a worker of its own, and only once a piece is first checked, so the setup (about 800 KB)
// is never read by a page that opens no EthStorage file.
import { trustedSetup } from '@paulmillr/trusted-setups/fast-kzg.js'
import { KZG } from 'micro-eth-signer/kzg.js'
import { BLOB_BYTES } from './blob.js'
import { fromHex, toHex } from '../bytes.js'

let kzg: KZG | undefined

/** The 48-byte commitment of a blob whose 4096 elements are each below the scalar modulus (the library refuses one that is not). */
export function commitBlob (blob: Uint8Array): Uint8Array {
  if (blob.length !== BLOB_BYTES) throw new RangeError(`a blob is ${String(BLOB_BYTES)} bytes`)
  kzg ??= new KZG(trustedSetup)
  return fromHex(kzg.blobToKzgCommitment(`0x${toHex(blob)}`))
}
