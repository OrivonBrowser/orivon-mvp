// The hidden host of the Ledger Account: ACCOUNT_0_1 for Ethereum keys that stay on a Ledger. Nothing is imported from the browser. The
// accounts the person added (a path and the address the device gave for it) and the public key of every path read so far are kept in this
// page's own storage, so the wallet is answered without the device; a signature is made only after the device gives the key of its path
// again and it is the key kept. `createLedgerAccount` takes the storage, the way to a device and a place to say what the panel should
// show, so it runs under Node as well as in the host.
import { findLedger, LedgerError, openTransport } from './ledger-hid.js'
import { keccak256, ledgerEth, personalMessageDigest, recoveredSignature, toHex, typedDataHashes } from './ledger-eth.js'

export const CHANNEL = 'ledger-account'
const STORE_KEY = 'ledger-account'
const TYPE = 'ledger'
const SCHEME = 'secp256k1-ecdsa'
/** The two key lists the declaration names: one account per hardened index, or one address per index of the first account. */
const PATH = /^m\/44'\/60'\/(?:(0|[1-9][0-9]{0,9})'\/0\/0|0'\/0\/(0|[1-9][0-9]{0,9}))$/
/** The first byte of an Ethereum payload, which names its kind (the browser puts it there). */
const PAYLOAD_TAGS = { 'eth-transaction': 1, 'eth-personal-message': 2, 'eth-typed-data': 3 }
const REFUSAL_OF = { 'no-device': 'needs-setup', 'no-app': 'needs-setup', locked: 'locked', rejected: 'rejected', blind: 'unsupported', unsupported: 'unsupported' }
const STEP_OF = { 'no-device': 1, locked: 1, 'other-device': 1, 'no-app': 2 }

const refused = (reason) => ({ ok: false, reason })
const fromHex = (hex) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16))
const servedPath = (path) => typeof path === 'string' && (PATH.exec(path)?.slice(1).every((index) => index === undefined || Number(index) < 0x80000000) ?? false)
const refusalOf = (error) => REFUSAL_OF[error instanceof LedgerError ? error.word : ''] ?? 'failed'
function stateFor (error) {
  const word = error instanceof LedgerError ? error.word : 'device'
  return { step: STEP_OF[word] ?? 3, word, signing: false }
}

/** @typedef {{ id: string, path: string, address: string, label: string, createdAt: number }} LedgerAccountRecord */

/** The accounts and the keys read, in a `Storage`. Reads the storage afresh each time, so the page that adds an account and the host agree. */
export function accountStore (storage) {
  const read = () => {
    try {
      const value = JSON.parse(storage.getItem(STORE_KEY) ?? 'null')
      if (typeof value !== 'object' || value === null || !Array.isArray(value.accounts) || typeof value.keys !== 'object' || value.keys === null) return { accounts: [], keys: {}, next: 1 }
      return { accounts: value.accounts, keys: value.keys, next: Number.isSafeInteger(value.next) ? value.next : value.accounts.length + 1 }
    } catch {
      return { accounts: [], keys: {}, next: 1 }
    }
  }
  const write = (value) => { storage.setItem(STORE_KEY, JSON.stringify(value)) }
  const valid = (account) => typeof account?.id === 'string' && servedPath(account.path) && typeof account.address === 'string' && typeof account.label === 'string' && Number.isSafeInteger(account.createdAt)
  return {
    /** @returns {LedgerAccountRecord[]} */
    accounts: () => read().accounts.filter(valid),
    keyAt: (path) => { const hex = read().keys[path]; return typeof hex === 'string' ? hex : undefined },
    rememberKey (path, hex) {
      const value = read()
      value.keys[path] = hex
      write(value)
    },
    /** Adds the account at `path` (once), with the key and address the device gave for it. */
    add ({ path, address, publicKey, now = Date.now() }) {
      if (!servedPath(path)) throw new LedgerError('unsupported', 'a path the declaration does not list')
      const value = read()
      const kept = value.accounts.find((account) => account.path === path)
      if (kept !== undefined) return kept
      const account = { id: `ledger-${String(value.next)}`, path, address, label: `Ledger ${address.slice(0, 6)}...${address.slice(-4)}`, createdAt: now }
      write({ accounts: [...value.accounts, account], keys: { ...value.keys, [path]: toHex(publicKey) }, next: value.next + 1 })
      return account
    }
  }
}

/** The 65 bytes the device's signature of `body` comes to, checked against `publicKey`, the key of the path. */
async function sign (ledger, { path, payloadType }, body, publicKey, signal) {
  if (payloadType === 'eth-transaction') return recoveredSignature(await ledger.signTransaction(path, body, { signal }), keccak256(body), publicKey)
  if (payloadType === 'eth-personal-message') return recoveredSignature(await ledger.signPersonalMessage(path, body, { signal }), personalMessageDigest(body), publicKey)
  const { domainSeparator, messageHash } = typedDataHashes(body)
  const digest = keccak256(Uint8Array.from([0x19, 0x01, ...domainSeparator, ...messageHash]))
  return recoveredSignature(await ledger.signTypedHashes(path, domainSeparator, messageHash, { signal }), digest, publicKey)
}

/**
 * @param {{ store: ReturnType<typeof accountStore>, open: () => Promise<ReturnType<typeof ledgerEth>>, notify?: (state: object) => void }} deps
 * `open` gives the Ethereum app on the connected device, or throws a `LedgerError`; `notify` hears each change of what the panel should show.
 */
export function createLedgerAccount ({ store, open, notify = () => {} }) {
  let status = { step: 1, word: 'no-device', signing: false }
  let queue = Promise.resolve()
  const say = (next) => {
    status = next
    notify(next)
  }
  // The device answers one command at a time, and a command may wait minutes for the person.
  const serial = (work) => {
    const run = queue.then(work)
    queue = run.then(() => {}, () => {})
    return run
  }
  const failed = (error) => {
    say(stateFor(error))
    return refused(refusalOf(error))
  }
  const unserved = (accountId, scheme, path) => {
    if (!store.accounts().some((account) => account.id === accountId)) return refused('unknown-account')
    if (scheme !== SCHEME) return refused('unsupported')
    return servedPath(path) ? null : refused('path-not-served')
  }

  return {
    state: () => status,
    /** Asks the device whether it is there with the Ethereum app open, and says so; while a signature waits it only repeats what it said. */
    async probe () {
      if (status.signing) return notify(status)
      await serial(async () => {
        try {
          await (await open()).appConfiguration()
          say({ step: 3, word: null, signing: false })
        } catch (error) {
          say(stateFor(error))
        }
      })
    },
    protocol: {
      accountTypes: () => [TYPE],
      accountList: () => store.accounts().map((account) => ({ id: account.id, type: TYPE, label: account.label, createdAt: account.createdAt, backedUp: true, state: 'ready' })),
      accountGetKey: async (_context, accountId, request) => {
        const bad = unserved(accountId, request?.scheme, request?.path)
        if (bad !== null) return bad
        const known = store.keyAt(request.path)
        if (known !== undefined) return { ok: true, publicKey: fromHex(known) }
        return await serial(async () => {
          try {
            const { publicKey } = await (await open()).getAddress(request.path)
            store.rememberKey(request.path, toHex(publicKey))
            return { ok: true, publicKey }
          } catch (error) {
            return failed(error)
          }
        })
      },
      accountCipher: () => refused('unsupported'),
      accountOperateMany: () => refused('unsupported'),
      accountOperate: async (context, accountId, request) => {
        const bad = unserved(accountId, request?.scheme, request?.path)
        if (bad !== null) return bad
        const tag = PAYLOAD_TAGS[request.payloadType]
        if (tag === undefined || !ArrayBuffer.isView(request.payload) || request.payload.byteLength === 0) return refused('unsupported')
        const payload = new Uint8Array(request.payload.buffer, request.payload.byteOffset, request.payload.byteLength)
        if (payload[0] !== tag) return refused('unsupported')
        return await serial(async () => {
          try {
            const ledger = await open()
            // The key of this path is the one the wallet holds this account to: a device with other keys is never asked to sign.
            const { publicKey } = await ledger.getAddress(request.path, { signal: context?.signal })
            const hex = toHex(publicKey)
            const known = store.keyAt(request.path)
            if (known !== undefined && known !== hex) throw new LedgerError('other-device')
            if (known === undefined) store.rememberKey(request.path, hex)
            say({ step: 3, word: null, signing: true })
            const signature = await sign(ledger, request, payload.subarray(1), publicKey, context?.signal)
            say({ step: 3, word: null, signing: false })
            return { ok: true, signature }
          } catch (error) {
            return failed(error)
          }
        })
      }
    }
  }
}

/** The `open` of `createLedgerAccount` over a WebHID object: finds the connected Ledger and keeps one line to it until it closes or is lost. */
export function ledgerOpener (hid) {
  let transport
  return async () => {
    if (hid === undefined) throw new LedgerError('no-device')
    if (transport === undefined || transport.closed) {
      const device = findLedger(await hid.getDevices())
      if (device === undefined) throw new LedgerError('no-device')
      try {
        transport = await openTransport(device, hid)
      } catch {
        throw new LedgerError('no-device', 'the device could not be opened')
      }
    }
    return ledgerEth(transport)
  }
}

function start () {
  const hid = navigator.hid
  const channel = new BroadcastChannel(CHANNEL)
  const account = createLedgerAccount({ store: accountStore(localStorage), open: ledgerOpener(hid), notify: (state) => channel.postMessage({ type: 'state', ...state }) })
  channel.onmessage = (event) => { if (event.data?.type === 'probe') void account.probe() }
  for (const type of ['connect', 'disconnect']) hid?.addEventListener(type, () => { void account.probe() })
  globalThis.ledgerState = account.state
  globalThis.orivonIntegration.provide('ACCOUNT_0_1', account.protocol)
}

if (typeof globalThis.orivonIntegration === 'object' && globalThis.orivonIntegration !== null) start()
