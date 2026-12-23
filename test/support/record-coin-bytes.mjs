// Writes the values of `recorded-coin-bytes.json` anew from the coin library, for every argument list the file holds:
// `node test/support/record-coin-bytes.mjs`, from the repository's root.
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { decode, encodeArg } from './recorded-coin-calls.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const bundle = `${here}.recorded-coin-library.mjs`
await build({
  stdin: {
    contents: `export { encodeApprove, encodeDepositWithExpiry } from './thorchain-calls.js'
export { encodeTransfer } from './eth-token-calls.js'
export { encodePermit2Approve } from './uniswap-calls.js'
export { compressedPublicKey, xOnlyPublicKey } from '../keys/secp256k1.js'
export { ethPayload } from '../sign-payloads/eth.js'
export { encodeAddress } from '../btc/btc-address.js'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownScript } from '../btc/tests/psbt-fixtures.js'
import { signDigestPayload } from '../sign-payloads/digest.js'
import { cipher } from '../nostr/nip44.js'
export const sendBookChange = () => ownScript(BIP84(0, 1), 'p2wpkh')
const spend = () => ({ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, path: BIP84(0), fingerprint: MASTER_FINGERPRINT, proof: true })
export const sendBookPsbt = (...pairs) => buildPsbt([spend()], Array.from({ length: pairs.length / 2 }, (_, at) => ({ script: pairs[at * 2], amount: pairs[at * 2 + 1] }))).bytes
export const digestSignature = (payloadType, payload, key) => signDigestPayload({ payloadType, payload, scheme: 'secp256k1-ecdsa', path: "m/9'/0'/0'" }, { fingerprint: 0, privateKeyAt: () => key.slice() }).signature
export const nip44Seal = (key, peerPublicKey, payload) => cipher(key, { direction: 'encrypt', peerPublicKey, payload })`,
    resolveDir: `${here}../../src/wallet/eth`,
    loader: 'ts'
  },
  bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'warning'
})
try {
  const library = await import(pathToFileURL(bundle).href)
  const file = `${here}recorded-coin-bytes.json`
  const recorded = JSON.parse(readFileSync(file, 'utf8'))
  for (const [name, entries] of Object.entries(recorded)) {
    for (const key of Object.keys(entries)) entries[key] = encodeArg(library[name](...JSON.parse(key).map(decode)))
  }
  writeFileSync(file, `${JSON.stringify(recorded, null, 1)}\n`)
} finally {
  unlinkSync(bundle)
}
