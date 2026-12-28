// The paired devices, in the host's storage; the panel reads and writes the same record. An account's id comes from the device and one
// of its keys, never from a counter: `<fingerprint>-<first 16 hex of the sha256 of that key's public key and chain code>`. The browser
// holds an Account to the first key it reads for an id and a path, for good, so an id is never given to different keys. A fingerprint
// is four bytes a code merely claims, so it proves nothing about the seed: a code joins a stored account only when it holds a key
// that account holds too (the same path, or a path one derives from the other) and no key of it disagrees with the account's. Any
// other code is a new account, with the id of the first of its keys whose id no account holds. The keys of a removed account are
// remembered so that its id cannot be taken by others.

import { bytesToHex, concatBytes, hexToBytes, sha256 } from '../vendor/bitcoin.js'
import { kindOf } from './key-list.js'
import { deriveFrom, validKey } from './keys.js'

const STORE_KEY = 'qr-wallet'
export const MAX_ACCOUNTS = 64
const MAX_KEYS = 32
const MAX_REMOVED = 512
const MAX_NAME = 40
const ID = /^([0-9a-f]{8})-[0-9a-f]{16}$/
const FINGERPRINT = /^(?!0{8}$)[0-9a-f]{8}$/

export class StoreError extends Error {
  /** @param {'invalid' | 'conflict' | 'full'} code */
  constructor (code, message) {
    super(message)
    this.name = 'StoreError'
    this.code = code
  }
}

/** @typedef {{ path: string, publicKey: string, chainCode: string, kind: string }} StoredKey */
/** @typedef {{ id: string, fingerprint: string, device: { name: string, firmware?: string }, label: string, createdAt: number, keys: StoredKey[] }} StoredAccount */

const copyKey = (key) => ({ path: key.path, publicKey: key.publicKey, chainCode: key.chainCode, kind: key.kind })

/** The id an account gets from one of its keys. */
export function accountIdOf (fingerprint, key) {
  return `${fingerprint}-${bytesToHex(sha256(concatBytes(hexToBytes(key.publicKey), hexToBytes(key.chainCode)))).slice(0, 16)}`
}

const differs = (derived, key) => bytesToHex(derived.publicKey) !== key.publicKey || bytesToHex(derived.chainCode) !== key.chainCode

/** Whether two keys of one device say different things: the same path with other keys, or a key that is not what the other derives at its path. */
function disagree (a, b) {
  const fromA = deriveFrom(a, b.path)
  if (fromA !== null) return differs(fromA, b)
  const fromB = deriveFrom(b, a.path)
  return fromB !== null && differs(fromB, a)
}

/** Whether two keys of one device are about one chain: the same path, or a path that one derives from the other. */
const meets = (a, b) => deriveFrom(a, b.path) !== null || deriveFrom(b, a.path) !== null

/** Whether `key` is one the account already gives: its own or one it derives. */
const covers = (account, key) => account.keys.some((held) => deriveFrom(held, key.path) !== null)

const validName = (value) => typeof value === 'string' && value.length > 0 && value.length <= MAX_NAME

function validKeys (keys) {
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX_KEYS || !keys.every(validKey)) return false
  return keys.every((key, at) => keys.every((other, to) => at === to || (key.path !== other.path && !disagree(key, other))))
}

/** Whether a stored account is what `add` writes: its id is the one its fingerprint and one of its keys give. */
function validAccount (account) {
  if (typeof account !== 'object' || account === null || typeof account.id !== 'string' || typeof account.device !== 'object' || account.device === null) return false
  if (!FINGERPRINT.test(account.fingerprint) || ID.exec(account.id)?.[1] !== account.fingerprint) return false
  if (!validName(account.device.name) || (account.device.firmware !== undefined && !validName(account.device.firmware))) return false
  if (typeof account.label !== 'string' || account.label.length === 0 || account.label.length > 100 || !Number.isSafeInteger(account.createdAt) || account.createdAt < 0) return false
  return validKeys(account.keys) && account.keys.some((key) => accountIdOf(account.fingerprint, key) === account.id)
}

/** The keys of removed accounts by id, as far as storage holds them in the shape `remove` writes. */
function removedOf (value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const kept = {}
  for (const [id, keys] of Object.entries(value)) {
    if (ID.test(id) && Array.isArray(keys) && keys.length <= MAX_KEYS && keys.every((key) => typeof key === 'object' && key !== null && validKey({ ...key, kind: kindOf(key.path) }))) kept[id] = keys
  }
  return kept
}

/** Reads a pairing as `readPairing` gives it, and gives back what the store keeps of it; throws when it is not one. */
function checkedPairing (pairing) {
  if (typeof pairing !== 'object' || pairing === null || !FINGERPRINT.test(pairing.fingerprint) || typeof pairing.device !== 'object' || pairing.device === null) {
    throw new StoreError('invalid', 'This is not a device the QR Wallet can keep')
  }
  const { name, firmware } = pairing.device
  if (!validName(name) || (firmware !== undefined && !validName(firmware)) || !validKeys(pairing.keys)) throw new StoreError('invalid', 'This is not a device the QR Wallet can keep')
  return { fingerprint: pairing.fingerprint, device: { name, ...(firmware === undefined ? {} : { firmware }) }, keys: pairing.keys.map(copyKey) }
}

/**
 * The accounts in a `Storage`. Each call reads the storage afresh, so the panel that pairs a device and the host that answers for it
 * agree; storage that cannot be read as what `add` wrote holds no accounts.
 * @param {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }} storage
 * @param {{ now?: () => number }} [options]
 */
export function accountStore (storage, { now = Date.now } = {}) {
  const read = () => {
    try {
      const value = JSON.parse(storage.getItem(STORE_KEY) ?? 'null')
      if (typeof value !== 'object' || value === null || !Array.isArray(value.accounts)) return { accounts: [], removed: {} }
      return { accounts: value.accounts.filter(validAccount), removed: removedOf(value.removed) }
    } catch {
      return { accounts: [], removed: {} }
    }
  }
  const write = (state) => { storage.setItem(STORE_KEY, JSON.stringify({ v: 1, ...state })) }

  return {
    /** @returns {StoredAccount[]} */
    accounts: () => read().accounts,
    /** @returns {StoredAccount | undefined} */
    account: (id) => read().accounts.find((account) => account.id === id),

    /**
     * Keeps a paired device. A code joins the stored account of its fingerprint that holds a key it holds too and that no key of it
     * disagrees with (nor one the account held before a removal), and adds what is new; a code that shares nothing with an account,
     * or disagrees with it anywhere, is a new account, whatever fingerprint it claims. Throws a `StoreError`: `invalid` for what is no
     * pairing, `conflict` when every key's id is held by keys that disagree with the code's, `full` when there is no room for another account.
     * @returns {{ account: StoredAccount, created: boolean, added: string[] }} `added` are the paths of the keys the account did not hold
     */
    add (pairing) {
      const paired = checkedPairing(pairing)
      const state = read()
      const same = state.accounts.find((account) => account.fingerprint === paired.fingerprint &&
        paired.keys.some((key) => account.keys.some((held) => meets(held, key))) &&
        paired.keys.every((key) => [...account.keys, ...(state.removed[account.id] ?? [])].every((held) => !disagree(held, key))))
      if (same !== undefined) {
        const fresh = paired.keys.filter((key) => !covers(same, key))
        if (fresh.length === 0) return { account: same, created: false, added: [] }
        const account = { ...same, keys: [...same.keys, ...fresh] }
        if (!validKeys(account.keys)) throw new StoreError('invalid', 'This is not a device the QR Wallet can keep')
        write({ ...state, accounts: state.accounts.map((held) => (held.id === same.id ? account : held)) })
        return { account, created: false, added: fresh.map((key) => key.path) }
      }
      // The id of the first key whose id no account holds, and no removed account held for keys that disagree with this code's.
      const taken = (id) => state.accounts.some((account) => account.id === id) || (state.removed[id] ?? []).some((old) => paired.keys.some((key) => disagree(old, key)))
      const first = paired.keys.find((key) => !taken(accountIdOf(paired.fingerprint, key)))
      if (first === undefined) throw new StoreError('conflict', 'This code claims to come from a device that is already paired, but its keys are not that device\'s')
      if (state.accounts.length >= MAX_ACCOUNTS) throw new StoreError('full', 'There is no room for another device')
      /** @type {StoredAccount} */
      const account = { id: accountIdOf(paired.fingerprint, first), fingerprint: paired.fingerprint, device: paired.device, label: `${paired.device.name} ${paired.fingerprint}`, createdAt: now(), keys: paired.keys }
      write({ ...state, accounts: [...state.accounts, account] })
      return { account, created: true, added: account.keys.map((key) => key.path) }
    },

    /** Removes an account, which is the person's choice. Its keys stay on record so that its id is never given to other keys. */
    remove (id) {
      const state = read()
      const account = state.accounts.find((held) => held.id === id)
      if (account === undefined) return false
      const earlier = Array.isArray(state.removed[id]) ? state.removed[id] : []
      const kept = [...earlier, ...account.keys.filter((key) => !earlier.some((old) => old.path === key.path))].map((key) => ({ path: key.path, publicKey: key.publicKey, chainCode: key.chainCode }))
      const { [id]: _replaced, ...others } = state.removed
      const removed = Object.fromEntries(Object.entries({ ...others, [id]: kept }).slice(-MAX_REMOVED))
      write({ accounts: state.accounts.filter((held) => held.id !== id), removed })
      return true
    }
  }
}
