// Addresses of a set of keys, for the person to check against the device's own screen: a pairing code is not signed, so what the code
// says is only as good as the person's eye. The check screen shows one address for every key that would be kept (`keyAddresses`); the
// list of paired devices shows the first address of each chain (`firstAddresses`). Ethereum's is the checksummed 0x address; Bitcoin's
// is the key's kind's. The keys come from `keyAt` (key-list.js, keys.js), the hashing and the script encodings from the vendored
// libraries.

import { NETWORK, p2pkh, p2sh, p2tr, p2wpkh, secp256k1, TEST_NETWORK } from '../vendor/bitcoin.js'
import { keccak_256 } from '../vendor/eth-digest.js'
import { ECDSA, SCHNORR, servedPath } from './key-list.js'
import { keyAt } from './keys.js'

/** The first key of each Ethereum list, in the order a wallet shows them: MetaMask's, then the legacy list's. */
const ETHEREUM_FIRST = ["m/44'/60'/0'/0/0", "m/44'/60'/0'/0"]
/** Bitcoin's kinds in the order they are shown, with the purpose of each and the words for it. */
const BITCOIN_KINDS = [
  { purpose: 84, label: 'native SegWit' },
  { purpose: 86, label: 'Taproot' },
  { purpose: 49, label: 'SegWit' },
  { purpose: 44, label: 'legacy' }
]

const hexOf = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

/** An Ethereum address in EIP-55 mixed case, from a compressed public key. */
export function ethereumAddress (publicKey) {
  const raw = secp256k1.ProjectivePoint.fromHex(publicKey).toRawBytes(false).slice(1)
  const lower = hexOf(keccak_256(raw).slice(-20))
  const hash = hexOf(keccak_256(new TextEncoder().encode(lower)))
  return `0x${[...lower].map((digit, at) => (digit >= 'a' && Number.parseInt(hash[at], 16) >= 8 ? digit.toUpperCase() : digit)).join('')}`
}

function bitcoinAddress (purpose, account, path, network) {
  const key = keyAt(account, purpose === 86 ? SCHNORR : ECDSA, path)
  if (!key.ok) return null
  switch (purpose) {
    case 84: return p2wpkh(key.publicKey, network).address
    case 86: return p2tr(key.publicKey, undefined, network).address
    case 49: return p2sh(p2wpkh(key.publicKey, network), network).address
    default: return p2pkh(key.publicKey, network).address
  }
}

/**
 * The first address of each chain the keys serve.
 * @param {Array<{ path: string, publicKey: string, chainCode: string, kind: string }>} keys the stored keys of one device, or some of them
 * @returns {Array<{ chain: 'ethereum' | 'bitcoin', label: string, path: string, address: string }>}
 */
export function firstAddresses (keys) {
  const account = { keys }
  const found = []
  for (const path of ETHEREUM_FIRST) {
    const key = keyAt(account, ECDSA, path)
    if (!key.ok) continue
    found.push({ chain: 'ethereum', label: 'Ethereum', path, address: ethereumAddress(key.publicKey) })
    break
  }
  for (const coin of [0, 1]) {
    for (const { purpose, label } of BITCOIN_KINDS) {
      const path = `m/${String(purpose)}'/${String(coin)}'/0'/0/0`
      const address = bitcoinAddress(purpose, account, path, coin === 0 ? NETWORK : TEST_NETWORK)
      if (address !== null) found.push({ chain: 'bitcoin', label: `Bitcoin${coin === 1 ? ' testnet' : ''}, ${label}`, path, address })
    }
  }
  return found
}

/** The address shown for one kept key: the first one under it, or its own when it is an address's key itself. */
function keyRow (key) {
  const [purpose, coin] = key.path.slice(2).split('/')
  const path = [`${key.path}/0/0`, `${key.path}/0`, key.path].find((each) => servedPath(ECDSA, each))
  if (path === undefined) return null
  if (key.kind === 'ethereum') {
    const found = keyAt({ keys: [key] }, ECDSA, path)
    return found.ok ? { chain: 'ethereum', label: `Ethereum, ${path}`, path, address: ethereumAddress(found.publicKey) } : null
  }
  const testnet = coin === "1'"
  const number = Number.parseInt(purpose, 10)
  const address = bitcoinAddress(number, { keys: [key] }, path, testnet ? TEST_NETWORK : NETWORK)
  const { label } = BITCOIN_KINDS.find((kind) => kind.purpose === number)
  return address === null ? null : { chain: 'bitcoin', label: `Bitcoin${testnet ? ' testnet' : ''}, ${label}, ${path}`, path, address }
}

/**
 * One row for every key, in the keys' order. A key that no address can be shown for gives no row, and pairing does not keep it.
 * @param {Array<{ path: string, publicKey: string, chainCode: string, kind: string }>} keys keys of one device
 * @returns {Array<{ chain: 'ethereum' | 'bitcoin', label: string, path: string, address: string }>}
 */
export function keyAddresses (keys) {
  return keys.flatMap((key) => keyRow(key) ?? [])
}
