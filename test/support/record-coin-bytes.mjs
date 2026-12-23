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
export { encodeAddress } from '../btc/btc-address.js'`,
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
